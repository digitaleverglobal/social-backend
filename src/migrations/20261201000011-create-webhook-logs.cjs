'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'webhook_logs',
      {
        id: { type: Sequelize.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
        object_type: { type: Sequelize.STRING(50), allowNull: true },
        payload: { type: Sequelize.JSON, allowNull: false },
        signature_valid: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        processed: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        error: { type: Sequelize.TEXT, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' },
    );
    await queryInterface.addIndex('webhook_logs', ['created_at']);
    await queryInterface.addIndex('webhook_logs', ['processed']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('webhook_logs');
  },
};
