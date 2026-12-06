import { Op } from 'sequelize';
import { QuickReply, User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';

export async function list(req, res) {
  const where = {};
  if (req.query.search) {
    const q = `%${req.query.search}%`;
    where[Op.or] = [{ shortcut: { [Op.like]: q } }, { title: { [Op.like]: q } }, { body: { [Op.like]: q } }];
  }
  const rows = await QuickReply.findAll({
    where,
    include: [{ model: User, as: 'creator', attributes: ['id', 'name'] }],
    order: [['shortcut', 'ASC']],
  });
  res.json({ data: rows });
}

export async function create(req, res) {
  const row = await QuickReply.create({
    shortcut: req.body.shortcut.replace(/^\//, '').trim().toLowerCase(),
    title: req.body.title,
    body: req.body.body,
    created_by: req.user.id,
  });
  res.status(201).json({ data: row });
}

async function getEditable(req) {
  const row = await QuickReply.findByPk(req.params.id);
  if (!row) throw ApiError.notFound('Quick reply not found');
  if (req.user.role !== 'admin' && row.created_by !== req.user.id) {
    throw ApiError.forbidden('You can only modify quick replies you created');
  }
  return row;
}

export async function update(req, res) {
  const row = await getEditable(req);
  if (req.body.shortcut !== undefined) row.shortcut = req.body.shortcut.replace(/^\//, '').trim().toLowerCase();
  if (req.body.title !== undefined) row.title = req.body.title;
  if (req.body.body !== undefined) row.body = req.body.body;
  await row.save();
  res.json({ data: row });
}

export async function remove(req, res) {
  const row = await getEditable(req);
  await row.destroy();
  res.status(204).end();
}
