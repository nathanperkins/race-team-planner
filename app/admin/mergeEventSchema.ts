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

export const mergeEventSchema = z
  .object({
    sourceEventId: routeIdSchema,
    targetEventId: routeIdSchema,
    raceMapping: idMappingSchema('race'),
    carClassMapping: idMappingSchema('car class'),
  })
  .refine((data) => data.sourceEventId !== data.targetEventId, {
    message: 'Source and target events must be different.',
    path: ['targetEventId'],
  })

export type MergeEventPayload = z.infer<typeof mergeEventSchema>
