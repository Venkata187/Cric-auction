"""Derive the seeded player catalog from the local Cricsheet archive."""
import argparse
from collections import Counter, defaultdict
import csv
import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[2]
CONFIG = json.loads((ROOT / "shared/scoring.json").read_text())
REGISTRATIONS = ROOT / "db/data/registrations.csv"


def load_registrations():
    with REGISTRATIONS.open(encoding="utf-8", newline="") as file:
        registrations = {}
        for row in csv.DictReader(file):
            player_id = row["player_id"]
            if (player_id in registrations or not row["country"] or not row["source"].startswith("https://")
                    or row["is_overseas"] != str(row["country"] != "India").lower()):
                raise ValueError(f"Invalid registration for {player_id}")
            registrations[player_id] = {
                "country": row["country"],
                "overseas": row["is_overseas"] == "true",
                "countrySource": row["source"],
            }
        return registrations
FIELDS = (
    "matches", "runs", "balls", "outs", "sixes", "wickets", "bowlingBalls",
    "bowlingRuns", "deathBalls", "deathRuns", "deathWickets",
)
BOWLER_WICKETS = {
    "bowled", "caught", "caught and bowled", "lbw", "stumped", "hit wicket",
}


def summarize(lines):
    totals = {key: sum(line[key] for line in lines) for key in FIELDS}
    totals.update(
        strikeRate=round(100 * totals["runs"] / max(1, totals["balls"]), 1),
        average=round(totals["runs"] / max(1, totals["outs"]), 1),
        economy=round(6 * totals["bowlingRuns"] / max(1, totals["bowlingBalls"]), 2),
    )
    return totals


def extract(archive):
    registrations = load_registrations()
    lines = defaultdict(lambda: defaultdict(Counter))
    seasons = defaultdict(Counter)
    names, clubs, most_recent = {}, {}, {}
    matches = 0
    latest_date = ""
    with zipfile.ZipFile(archive) as source:
        for filename in source.namelist():
            if not filename.endswith(".json"):
                continue
            match = json.loads(source.read(filename))
            info = match["info"]
            date = max(info["dates"])
            season = str(info["season"])
            latest_date = max(date, latest_date)
            matches += 1
            registry = info["registry"]["people"]
            for team, members in info["players"].items():
                for name in members:
                    player = registry[name]
                    lines[player][season]["matches"] += 1
                    if date >= most_recent.get(player, ""):
                        names[player], clubs[player], most_recent[player] = name, team, date
            for innings in match.get("innings", []):
                if innings.get("super_over"):
                    continue
                death_start = max(0, info["overs"] - 5)
                for over in innings["overs"]:
                    death = over["over"] >= death_start
                    for ball in over["deliveries"]:
                        extras = ball.get("extras", {})
                        faced = "wides" not in extras
                        legal = faced and "noballs" not in extras
                        runs = ball["runs"]["batter"]
                        conceded = runs + extras.get("wides", 0) + extras.get("noballs", 0)
                        batter = lines[registry[ball["batter"]]][season]
                        bowler = lines[registry[ball["bowler"]]][season]
                        batter.update(runs=runs, balls=int(faced), sixes=int(runs == 6))
                        bowler.update(bowlingRuns=conceded, bowlingBalls=int(legal))
                        seasons[season].update(runs=runs, balls=int(faced), bowlingRuns=conceded, bowlingBalls=int(legal))
                        if death:
                            bowler.update(deathRuns=conceded, deathBalls=int(legal))
                        for wicket in ball.get("wickets", []):
                            kind = wicket["kind"]
                            if kind not in {"retired hurt", "retired not out"}:
                                lines[registry[wicket["player_out"]]][season]["outs"] += 1
                            if kind in BOWLER_WICKETS:
                                bowler["wickets"] += 1
                                bowler["deathWickets"] += int(death)
                            if kind == "stumped":
                                for fielder in wicket.get("fielders", []):
                                    lines[registry[fielder["name"]]][season]["stumpings"] += 1

    latest_year = int(latest_date[:4])
    season_year = {season: int(season[:4]) for season in seasons}
    pool_start = CONFIG["poolFromYear"]
    active_season = max(seasons, key=lambda season: season_year[season])
    players = []
    for player, blocks in lines.items():
        if player not in names or not any(season_year[s] >= pool_start and b["matches"] for s, b in blocks.items()):
            continue
        career = summarize(list(blocks.values()))
        recent = summarize([line for s, line in blocks.items() if season_year[s] >= pool_start])
        latest = summarize([blocks[active_season]])
        keeper = any(line["stumpings"] for line in blocks.values())
        appearances = max(career["matches"], 1)
        balls_per_game = career["bowlingBalls"] / appearances
        balls_faced = career["balls"] / appearances
        role = "all-rounder" if balls_per_game >= 6 and balls_faced >= 4 else "bowler" if balls_per_game >= 6 else "batter"
        impact = sum(
            (line["runs"] - line["balls"] * seasons[s]["runs"] / max(1, seasons[s]["balls"])
             if role != "bowler" else 0)
            + (line["bowlingBalls"] * seasons[s]["bowlingRuns"] / max(1, seasons[s]["bowlingBalls"])
               - line["bowlingRuns"] + line["wickets"] * CONFIG["wicketBonus"] if role != "batter" else 0)
            for s, line in blocks.items()
        ) / appearances + CONFIG["keeperBonus"] * keeper
        impact *= appearances / (appearances + CONFIG["shrinkageMatches"])
        clamp = lambda value: round(max(0, min(100, value)))
        players.append({
            "id": player, "name": names[player], "lastTeam": clubs[player], "role": role,
            "keeper": keeper, "active": latest["matches"] > 0,
            **registrations.get(player, {"overseas": None}),
            "impact": round(impact, 8), "career": career, "recent": recent, "latest": latest,
            "attributes": {
                "power": clamp(career["strikeRate"] / 2.7 + 390 * career["sixes"] / max(1, career["balls"])),
                "consistency": clamp(career["average"] * 2),
                "deathBowling": clamp(50 + 5 * (8.5 - 6 * career["deathRuns"] / career["deathBalls"])
                                      + 270 * career["deathWickets"] / career["deathBalls"])
                if career["deathBalls"] else 0,
            },
        })
    from bisect import bisect_left, bisect_right
    reference = sorted(p["impact"] for p in players if p["career"]["matches"] >= CONFIG["minimumCareerMatches"])
    for player in players:
        impact = player["impact"]
        low, high = bisect_left(reference, impact), bisect_right(reference, impact)
        percentile = (low + (high - low - 1) / 2) / max(1, len(reference) - 1)
        player["rating"] = round(100 * max(0, min(1, percentile)), 1)
        price = next(price for price in CONFIG["prices"] if player["rating"] >= price["minimum"])
        player["tier"], player["base"] = price["tier"], price["price"]
    players.sort(key=lambda p: (-p["rating"], -p["impact"], p["name"]))
    return {
        "meta": {"matches": matches, "seasons": len(seasons), "latestYear": latest_year, "latestDate": latest_date,
                 "poolSize": len(reference), "totalPlayers": len(players),
                 "overseasUnknown": sum(p["active"] and p["overseas"] is None for p in players)},
        "players": players,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=ROOT / "Details/ipl_json.zip")
    parser.add_argument("--output", type=Path, default=ROOT / "db/data/players.json")
    args = parser.parse_args()
    catalog = extract(args.archive)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    eligible = [p for p in catalog["players"] if p["career"]["matches"] >= CONFIG["minimumCareerMatches"]]
    for label, players in (("Top 20", eligible[:20]), ("Bottom 20", eligible[-20:])):
        print(label)
        for player in players:
            print(f'{player["rating"]:5.1f}  {player["impact"]:7.2f}  {player["role"]:11}  {player["name"]}')
    print(catalog["meta"])
