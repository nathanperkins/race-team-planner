import { z } from 'zod'

export const SaveRaceRegistrationUpdateSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(64),
      carClassId: z.string().min(1).max(64),
      teamId: z.string().min(1).max(64).nullable(),
    })
  )
  .max(500)

export const SaveRaceNewTeamsSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(64),
      name: z.string().trim().min(1).max(100),
    })
  )
  .max(100)

export const SaveRaceTeamNameOverridesSchema = z
  .record(z.string().min(1).max(64), z.string().trim().max(100))
  .refine((overrides) => Object.keys(overrides).length <= 100, 'Too many team name overrides')

export const SaveRacePendingAdditionsSchema = z
  .array(
    z.object({
      tempId: z.string().max(64).optional(),
      userId: z.string().min(1).max(64).nullable().optional(),
      manualDriverId: z.string().min(1).max(64).nullable().optional(),
      carClassId: z.string().min(1).max(64),
      teamId: z.string().min(1).max(64).nullable(),
    })
  )
  .max(500)

export const SaveRacePendingDropsSchema = z.array(z.string().min(1).max(64)).max(500)

export const SaveRaceTeamsSchema = z
  .array(
    z.object({
      teamId: z.string().min(1).max(64),
      carClassId: z.string().min(1).max(64),
    })
  )
  .max(100)
