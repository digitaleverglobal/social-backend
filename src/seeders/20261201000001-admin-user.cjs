'use strict';

require('dotenv').config();
const bcrypt = require('bcrypt');

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const email = (process.env.SEED_ADMIN_EMAIL || 'admin@example.com').toLowerCase();
    const [existing] = await queryInterface.sequelize.query('SELECT id FROM users WHERE email = ? LIMIT 1', {
      replacements: [email],
    });
    if (existing.length) return;

    const password = process.env.SEED_ADMIN_PASSWORD || '';
    if (process.env.NODE_ENV === 'production' && (password.length < 12 || password === 'ChangeMe123!')) {
      throw new Error('Set SEED_ADMIN_PASSWORD (12+ chars, not the example value) before seeding in production');
    }

    const now = new Date();
    await queryInterface.bulkInsert('users', [
      {
        name: process.env.SEED_ADMIN_NAME || 'Administrator',
        email,
        password_hash: await bcrypt.hash(password || 'ChangeMe123!', 12),
        role: 'admin',
        is_active: true,
        created_at: now,
        updated_at: now,
      },
    ]);
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('users', {
      email: (process.env.SEED_ADMIN_EMAIL || 'admin@example.com').toLowerCase(),
    });
  },
};
