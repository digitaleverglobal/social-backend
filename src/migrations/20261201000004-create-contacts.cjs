'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'contacts',
      {
        id: { type: Sequelize.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
        channel_id: {
          type: Sequelize.INTEGER.UNSIGNED,
          allowNull: false,
          references: { model: 'channels', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        platform: { type: Sequelize.ENUM('messenger', 'instagram', 'whatsapp'), allowNull: false },
        platform_user_id: { type: Sequelize.STRING(128), allowNull: false },
        name: { type: Sequelize.STRING(190), allowNull: true },
        username: { type: Sequelize.STRING(190), allowNull: true },
        phone: { type: Sequelize.STRING(32), allowNull: true },
        avatar_url: { type: Sequelize.TEXT, allowNull: true },
        profile_fetched_at: { type: Sequelize.DATE, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' },
    );
    await queryInterface.addIndex('contacts', ['channel_id', 'platform_user_id'], {
      unique: true,
      name: 'contacts_channel_platform_user_unique',
    });
    await queryInterface.addIndex('contacts', ['name']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('contacts');
  },
};
