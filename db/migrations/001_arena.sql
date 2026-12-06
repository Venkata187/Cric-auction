CREATE TABLE IF NOT EXISTS players (
  player_id VARCHAR(32) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  role VARCHAR(16) NOT NULL,
  is_wicketkeeper BOOLEAN NOT NULL,
  is_overseas BOOLEAN NULL,
  active_2026 BOOLEAN NOT NULL,
  impact_rating DECIMAL(5,1) NOT NULL,
  tier CHAR(1) NOT NULL,
  base_price_lakh INT NOT NULL,
  data_json JSON NOT NULL,
  KEY players_active (active_2026)
);

CREATE TABLE IF NOT EXISTS rooms (
  room_code CHAR(6) PRIMARY KEY,
  status VARCHAR(20) NOT NULL,
  paused BOOLEAN NOT NULL,
  remaining_ms BIGINT NULL,
  settings_json JSON NOT NULL,
  phase_started_at BIGINT NOT NULL,
  version BIGINT NOT NULL,
  KEY rooms_status (status)
);

CREATE TABLE IF NOT EXISTS members (
  room_code CHAR(6) NOT NULL,
  member_id CHAR(36) NOT NULL,
  team_name VARCHAR(30) NOT NULL,
  session_token CHAR(64) NOT NULL,
  avatar VARCHAR(16) NOT NULL,
  is_host BOOLEAN NOT NULL,
  last_seen_at BIGINT NOT NULL,
  online BOOLEAN NOT NULL,
  purse_lakh INT NOT NULL,
  PRIMARY KEY (room_code, member_id),
  KEY members_session (session_token)
);

CREATE TABLE IF NOT EXISTS room_players (
  room_code CHAR(6) NOT NULL,
  player_id VARCHAR(32) NOT NULL,
  member_id CHAR(36) NULL,
  price_lakh INT NOT NULL,
  PRIMARY KEY (room_code, player_id)
);

CREATE TABLE IF NOT EXISTS trades (
  room_code CHAR(6) NOT NULL,
  trade_id CHAR(36) NOT NULL,
  status VARCHAR(16) NOT NULL,
  payload_json JSON NOT NULL,
  PRIMARY KEY (room_code, trade_id)
);

CREATE TABLE IF NOT EXISTS lineups (
  room_code CHAR(6) NOT NULL,
  member_id CHAR(36) NOT NULL,
  locked BOOLEAN NOT NULL,
  payload_json JSON NOT NULL,
  PRIMARY KEY (room_code, member_id)
);

CREATE TABLE IF NOT EXISTS results (
  room_code CHAR(6) NOT NULL,
  member_id CHAR(36) NOT NULL,
  score DECIMAL(5,1) NULL,
  payload_json JSON NOT NULL,
  PRIMARY KEY (room_code, member_id)
);

CREATE TABLE IF NOT EXISTS room_snapshots (
  room_code CHAR(6) PRIMARY KEY,
  state_json JSON NOT NULL,
  version BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS room_events (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  room_code CHAR(6) NOT NULL,
  seq BIGINT NOT NULL,
  type VARCHAR(40) NOT NULL,
  payload_json JSON NOT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE KEY room_events_seq (room_code, seq)
);