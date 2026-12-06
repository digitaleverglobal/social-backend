import { Op } from 'sequelize';
import { User, Conversation } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { revokeAllForUser } from '../services/tokenService.js';
import { disconnectUser } from '../sockets/index.js';

export async function list(req, res) {
  const where = {};
  if (req.query.search) {
    where[Op.or] = [{ name: { [Op.like]: `%${req.query.search}%` } }, { email: { [Op.like]: `%${req.query.search}%` } }];
  }
  if (req.query.role) where.role = req.query.role;
  const users = await User.findAll({ where, order: [['name', 'ASC']] });
  res.json({ data: users });
}

/** Lightweight list of active teammates — available to every agent for assigning/transferring. */
export async function listAssignable(_req, res) {
  const users = await User.findAll({
    where: { is_active: true },
    attributes: ['id', 'name', 'role', 'avatar_url', 'last_seen_at'],
    order: [['name', 'ASC']],
  });
  res.json({ data: users });
}

export async function create(req, res) {
  const { name, email, password, role } = req.body;
  const user = await User.create({ name, email, password, role });
  res.status(201).json({ data: user });
}

export async function update(req, res) {
  const user = await User.findByPk(req.params.id);
  if (!user) throw ApiError.notFound('User not found');
  const isSelf = user.id === req.user.id;

  if (isSelf && (req.body.role === 'agent' || req.body.is_active === false)) {
    throw ApiError.badRequest('You cannot demote or deactivate your own account');
  }

  const roleChanged = req.body.role !== undefined && req.body.role !== user.role;
  for (const key of ['name', 'email', 'role', 'is_active']) {
    if (req.body[key] !== undefined) user[key] = req.body[key];
  }
  if (req.body.password) user.password = req.body.password;
  await user.save();

  if (user.is_active === false || req.body.password) {
    await revokeAllForUser(user.id);
    if (user.is_active === false) {
      // Return their open work to the shared queue
      await Conversation.update({ assigned_to: null }, { where: { assigned_to: user.id, status: { [Op.ne]: 'resolved' } } });
    }
  }
  // Socket rooms (admins/staff) are decided at handshake: force a reconnect so
  // a role change or deactivation takes effect immediately.
  if (roleChanged || user.is_active === false) await disconnectUser(user.id);
  res.json({ data: user });
}

/** Soft delete: users own messages/notes history, so they are deactivated rather than removed. */
export async function remove(req, res) {
  const user = await User.findByPk(req.params.id);
  if (!user) throw ApiError.notFound('User not found');
  if (user.id === req.user.id) throw ApiError.badRequest('You cannot delete your own account');
  await user.update({ is_active: false });
  await revokeAllForUser(user.id);
  await disconnectUser(user.id);
  await Conversation.update({ assigned_to: null }, { where: { assigned_to: user.id, status: { [Op.ne]: 'resolved' } } });
  res.status(204).end();
}
