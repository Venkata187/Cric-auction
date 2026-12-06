import { z } from 'zod';
import { avatars } from '@arena/shared';
import { requireRule } from './errors';

const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const ids = z.array(z.string().min(1).max(36)).max(25);
const code = z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/);
const team = z.string().trim().min(2).max(30).regex(/^[\p{L}\p{N} .&'’\-]+$/u, 'Use letters, numbers, spaces, or . & ’ - in a team name.');
const request = z.object({ commandId: z.uuid() });

export const settingsSchema = z.strictObject({
  purse: integer(500, 100000), minSquad: integer(12, 25), maxSquad: integer(12, 25),
  overseasSquad: integer(0, 25), overseasXI: integer(0, 11), substitutes: integer(1, 7),
  lowStep: integer(1, 500), highStep: integer(1, 500), stepAt: integer(1, 5000),
  bidSeconds: integer(3, 90), antiSnipeSeconds: integer(0, 30),
  poolSize: integer(1, 1000), fullPool: z.boolean(), activeOnly: z.boolean(), minMatches: integer(0, 500),
  tiers: z.array(z.enum(['S', 'A', 'B', 'C', 'D'])).min(1).max(5),
  order: z.enum(['sets', 'shuffle']), autoQueue: z.boolean(), autoPause: z.boolean(),
  unsoldRounds: integer(0, 2), nominations: integer(1, 12), discountUnsold: z.boolean(),
  tradeSeconds: integer(5, 3600), lineupSeconds: integer(5, 3600),
}).refine(settings => settings.minSquad <= settings.maxSquad, 'Squad maximum must cover the minimum.')
  .refine(settings => settings.minSquad >= 11 + settings.substitutes, 'Squad minimum must fit 11 starters and the bench.')
  .refine(settings => settings.overseasXI <= settings.overseasSquad, 'Overseas XI cap must fit within the squad cap.')
  .refine(settings => settings.antiSnipeSeconds <= settings.bidSeconds, 'The extension must fit within the bid timer.');

const lineup = z.strictObject({ xi: ids, bench: ids, impact: z.string().max(36).nullable() });
const tradeSide = z.strictObject({ players: ids.min(1), cash: integer(0, 100000) });
export const entrySchemas = {
  'room:create': request.extend({ team, avatar: z.enum(avatars), practice: z.boolean().optional() }),
  'room:join': request.extend({ team, avatar: z.enum(avatars), code }),
  'room:rejoin': z.object({ code, token: z.string().regex(/^[\w-]{43}$/) }),
};
export const schemas = {
  'room:updateSettings': request.extend({ settings: settingsSchema }),
  'room:ready': request.extend({ ready: z.boolean() }),
  'host:addCpu': request,
  'room:start': request,
  'lot:next': request,
  'bid:place': request.extend({ lotId: integer(1, 100000), amount: integer(1, 100000) }),
  'host:pause': request, 'host:resume': request,
  'host:terminate': request.extend({ showResults: z.boolean() }),
  'host:skipLot': request,
  'host:kick': request.extend({ memberId: z.uuid() }),
  'host:transfer': request.extend({ memberId: z.uuid() }),
  'host:claim': request,
  'host:advance': request,
  'unsold:nominate': request.extend({ playerIds: ids.min(1) }),
  'unsold:skip': request,
  'trade:propose': request.extend({ to: z.uuid(), give: tradeSide, take: tradeSide }),
  'trade:respond': request.extend({ tradeId: z.uuid(), accept: z.boolean() }),
  'trade:skip': request,
  'lineup:save': request.extend({ lineup }),
  'lineup:lock': request.extend({ lineup }),
  'lineup:autoPick': request,
  'emote:send': request.extend({ reaction: z.enum(['👏', '😂', '😢', '🔥']) }),
};

export type Command = { [K in keyof typeof schemas]: { type: K } & z.infer<typeof schemas[K]> }[keyof typeof schemas];

export function validatePayload<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  requireRule(parsed.success, 'BAD_PAYLOAD', parsed.error?.issues[0]?.message || 'Check the information and try again.');
  return parsed.data;
}
