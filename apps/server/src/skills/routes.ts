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
import { HttpError } from '../lib/http-error.js'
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
        description: 'Bibliothèque de skills des agents (format Agent Skills).',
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
        description: 'Un skill avec le contenu de son SKILL.md et la liste de ses fichiers.',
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
        description: 'Crée un skill depuis l’éditeur : le contenu de son SKILL.md.',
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
          'Réécrit le SKILL.md d’un skill (son name ne change pas). Un skill importé de git ' +
          'devient local.',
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
          'Liste les skills (dossiers avec un SKILL.md) d’un dépôt git, sous un dossier optionnel.',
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
        description: 'Importe les skills choisis d’un dépôt git (dossiers listés par le scan).',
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
        description: 'Récupère à nouveau un skill importé de git.',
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
          'Importe tous les skills d’une archive zip (multipart/form-data, un fichier, ' +
          `${MAX_SKILL_ARCHIVE_SIZE / 1024 / 1024} Mo maximum).`,
        consumes: ['multipart/form-data'],
        response: { 201: z.array(Skill), 400: ApiError, 409: ApiError, 413: ApiError },
      },
    },
    async (request, reply) => {
      const part = await request.file({ limits: { fileSize: MAX_SKILL_ARCHIVE_SIZE } })
      if (!part) throw new HttpError(400, 'Aucun fichier reçu')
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
