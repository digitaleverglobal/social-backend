import { Tag } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';

export async function list(_req, res) {
  res.json({ data: await Tag.findAll({ order: [['name', 'ASC']] }) });
}

export async function create(req, res) {
  const tag = await Tag.create({ name: req.body.name.trim(), color: req.body.color || '#6366f1' });
  res.status(201).json({ data: tag });
}

export async function update(req, res) {
  const tag = await Tag.findByPk(req.params.id);
  if (!tag) throw ApiError.notFound('Tag not found');
  await tag.update({ name: req.body.name ?? tag.name, color: req.body.color ?? tag.color });
  res.json({ data: tag });
}

export async function remove(req, res) {
  const tag = await Tag.findByPk(req.params.id);
  if (!tag) throw ApiError.notFound('Tag not found');
  await tag.destroy();
  res.status(204).end();
}
