import {
  ApiError,
  GitSkillsBody,
  GitSkillScan,
  ImportGitSkillsBody,
  MAX_SKILL_ARCHIVE_SIZE,
  Skill,
  SkillContentBody,
  SkillDetail,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { badRequest } from '../lib/http-error.js'
import { archiveTooLarge, type SkillLibraries } from './skill-service.js'

const Params = z.object({ name: z.string() })
const tags = ['skills']

export const skillRoutes: FastifyPluginAsyncZod<{ skills: SkillLibraries }> = async (
  app,
  { skills },
) => {
  app.get(
    '/skills',
    {
      schema: {
        tags,
        description: 'Skill library of the agents (Agent Skills format).',
        response: { 200: z.array(Skill) },
      },
    },
    (request) => skills.of(request.user!.id).list(),
  )

  app.get(
    '/skills/:name',
    {
      schema: {
        tags,
        description: 'A skill with the content of its SKILL.md and the list of its files.',
        params: Params,
        response: { 200: SkillDetail, 404: ApiError },
      },
    },
    (request) => skills.of(request.user!.id).get(request.params.name),
  )

  app.post(
    '/skills',
    {
      schema: {
        tags,
        description: 'Creates a skill from the editor: the content of its SKILL.md.',
        body: SkillContentBody,
        response: { 201: Skill, 400: ApiError, 409: ApiError },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await skills.of(request.user!.id).create(request.body.content)),
  )

  app.put(
    '/skills/:name',
    {
      schema: {
        tags,
        description:
          'Rewrites the SKILL.md of a skill (its name does not change). A skill imported from git ' +
          'becomes local.',
        params: Params,
        body: SkillContentBody,
        response: { 200: Skill, 400: ApiError, 404: ApiError },
      },
    },
    (request) => skills.of(request.user!.id).edit(request.params.name, request.body.content),
  )

  app.delete(
    '/skills/:name',
    {
      schema: { tags, params: Params, response: { 204: z.null(), 404: ApiError } },
    },
    async (request, reply) => {
      await skills.of(request.user!.id).delete(request.params.name)
      return reply.code(204).send(null)
    },
  )

  app.post(
    '/skills/git/scan',
    {
      schema: {
        tags,
        description:
          'Lists the skills (folders with a SKILL.md) of a git repository, under an optional folder.',
        body: GitSkillsBody,
        response: { 200: GitSkillScan, 400: ApiError },
      },
    },
    (request) => skills.of(request.user!.id).scanGit(request.body),
  )

  app.post(
    '/skills/git',
    {
      schema: {
        tags,
        description: 'Imports the chosen skills of a git repository (folders listed by the scan).',
        body: ImportGitSkillsBody,
        response: { 201: z.array(Skill), 400: ApiError, 409: ApiError },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await skills.of(request.user!.id).importGit(request.body)),
  )

  app.post(
    '/skills/:name/update',
    {
      schema: {
        tags,
        description: 'Fetches a skill imported from git again.',
        params: Params,
        response: { 200: Skill, 400: ApiError, 404: ApiError, 409: ApiError },
      },
    },
    (request) => skills.of(request.user!.id).update(request.params.name),
  )

  app.post(
    '/skills/zip',
    {
      schema: {
        tags,
        description:
          'Imports every skill of a zip archive (multipart/form-data, one file, ' +
          `${MAX_SKILL_ARCHIVE_SIZE / 1024 / 1024} MB maximum).`,
        consumes: ['multipart/form-data'],
        response: { 201: z.array(Skill), 400: ApiError, 409: ApiError, 413: ApiError },
      },
    },
    async (request, reply) => {
      const part = await request.file({ limits: { fileSize: MAX_SKILL_ARCHIVE_SIZE } })
      if (!part) throw badRequest('noFileReceived')
      let data: Buffer
      try {
        data = await part.toBuffer()
      } catch (error) {
        if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw archiveTooLarge()
        throw error
      }
      return reply.code(201).send(await skills.of(request.user!.id).importZip(data))
    },
  )
}
