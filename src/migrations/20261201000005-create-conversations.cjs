'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'conversations',
      {
        id: { type: Sequelize.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
        channel_id: {
          type: Sequelize.INTEGER.UNSIGNED,
          allowNull: false,
          references: { model: 'channels', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        contact_id: {
          type: Sequelize.INTEGER.UNSIGNED,
          allowNull: false,
          references: { model: 'contacts', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        platform: { type: Sequelize.ENUM('messenger', 'instagram', 'whatsapp'), allowNull: false },
        status: { type: Sequelize.ENUM('open', 'pending', 'resolved'), allowNull: false, defaultValue: 'open' },
        assigned_to: {
          type: Sequelize.INTEGER.UNSIGNED,
          allowNull: true,
          references: { model: 'users', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        unread_count: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        last_message_at: { type: Sequelize.DATE, allowNull: true },
        last_message_preview: { type: Sequelize.STRING(255), allowNull: true },
        last_message_direction: { type: Sequelize.ENUM('in', 'out'), allowNull: true },
        last_inbound_at: { type: Sequelize.DATE, allowNull: true },
        first_inbound_at: { type: Sequelize.DATE, allowNull: true },
        first_response_at: { type: Sequelize.DATE, allowNull: true },
        resolved_at: { type: Sequelize.DATE, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' },
    );
    await queryInterface.addIndex('conversations', ['channel_id', 'contact_id'], {
      unique: true,
      name: 'conversations_channel_contact_unique',
    });
    await queryInterface.addIndex('conversations', ['status', 'last_message_at']);
    await queryInterface.addIndex('conversations', ['assigned_to', 'status']);
    await queryInterface.addIndex('conversations', ['platform']);
    await queryInterface.addIndex('conversations', ['last_message_at']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('conversations');
  },
};
