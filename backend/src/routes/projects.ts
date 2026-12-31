import { Router } from 'express';
import {
  createProject,
  deleteProject,
  getProject,
  listAssets,
  listProjects,
  updateProject,
} from '../db/database.js';
import { storage } from '../storage/storage.js';
import type { ProjectPurpose, ProjectVibe } from '../../../shared/types.js';

export const projectsRouter = Router();

projectsRouter.get('/', (_req, res) => {
  res.json({ projects: listProjects() });
});

projectsRouter.post('/', (req, res) => {
  const { name, purpose, vibe, briefNote } = req.body as {
    name?: string;
    purpose?: ProjectPurpose;
    vibe?: ProjectVibe;
    briefNote?: string;
  };

  if (!name || !name.trim()) {
    res.status(400).json({ error: '项目名称不能为空' });
    return;
  }

  const project = createProject({
    name: name.trim(),
    purpose: purpose ?? '',
    vibe: vibe ?? 'ai_decide',
    briefNote: briefNote ?? '',
  });
  res.status(201).json({ project });
});

projectsRouter.get('/:id', (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }
  const assets = listAssets(project.id);
  res.json({ project, assets });
});

projectsRouter.patch('/:id', (req, res) => {
  const updated = updateProject(req.params.id, req.body);
  if (!updated) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }
  res.json({ project: updated });
});

projectsRouter.delete('/:id', async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }
  const assets = listAssets(project.id);
  for (const asset of assets) {
    await storage.delete(asset.storageKey);
    if (asset.thumbnailKey) {
      await storage.delete(asset.thumbnailKey);
    }
  }
  deleteProject(project.id);
  res.json({ ok: true });
});
