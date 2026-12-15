import { z } from 'zod'
import { ROUTE_ID_PATTERN } from '@/lib/validation'

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const MAX_MAPPING_ENTRIES = 50

const routeIdSchema = z
  .string()
  .regex(ROUTE_ID_PATTERN, 'Invalid identifier format.')
  .refine((val) => !UNSAFE_OBJECT_KEYS.has(val), {
    message: 'Invalid identifier format.',
  })

const idMappingSchema = (label: string) =>
  z
    .record(routeIdSchema, routeIdSchema)
    .refine((mapping) => Object.keys(mapping).length <= MAX_MAPPING_ENTRIES, {
      message: `At most ${MAX_MAPPING_ENTRIES} ${label} mappings are allowed.`,
    })

const discordThreadIdSchema = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,128}$/, 'Invalid Discord thread identifier.')
  .refine((val) => !UNSAFE_OBJECT_KEYS.has(val), {
    message: 'Invalid Discord thread identifier.',
  })

const teamThreadCollisionKeySchema = z
  .string()
  .regex(/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+$/, 'Invalid team thread collision key.')
  .refine((val) => !UNSAFE_OBJECT_KEYS.has(val), {
    message: 'Invalid team thread collision key.',
  })

export const mergeEventSchema = z
  .object({
    sourceEventId: routeIdSchema,
    targetEventId: routeIdSchema,
    allowSyncedSource: z.boolean().optional(),
    raceMapping: idMappingSchema('race'),
    carClassMapping: idMappingSchema('car class'),
    keptEventThreadId: discordThreadIdSchema.optional(),
    keptTeamThreadIds: z
      .record(teamThreadCollisionKeySchema, discordThreadIdSchema)
      .refine((mapping) => Object.keys(mapping).length <= MAX_MAPPING_ENTRIES, {
        message: `At most ${MAX_MAPPING_ENTRIES} team thread selections are allowed.`,
      })
      .optional(),
  })
  .refine((data) => data.sourceEventId !== data.targetEventId, {
    message: 'Source and target events must be different.',
    path: ['targetEventId'],
  })

export type MergeEventPayload = z.infer<typeof mergeEventSchema>
