'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'channels',
      {
        id: { type: Sequelize.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
        platform: { type: Sequelize.ENUM('messenger', 'instagram', 'whatsapp'), allowNull: false },
        external_id: { type: Sequelize.STRING(64), allowNull: false },
        name: { type: Sequelize.STRING(150), allowNull: false },
        encrypted_token: { type: Sequelize.TEXT, allowNull: false },
        meta: { type: Sequelize.JSON, allowNull: true },
        status: { type: Sequelize.ENUM('active', 'inactive', 'error'), allowNull: false, defaultValue: 'active' },
        last_error: { type: Sequelize.TEXT, allowNull: true },
        created_by: {
          type: Sequelize.INTEGER.UNSIGNED,
          allowNull: true,
          references: { model: 'users', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' },
    );
    await queryInterface.addIndex('channels', ['platform', 'external_id'], {
      unique: true,
      name: 'channels_platform_external_id_unique',
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('channels');
  },
};
