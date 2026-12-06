'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'messages',
      {
        id: { type: Sequelize.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
        conversation_id: {
          type: Sequelize.INTEGER.UNSIGNED,
          allowNull: false,
          references: { model: 'conversations', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        direction: { type: Sequelize.ENUM('in', 'out'), allowNull: false },
        type: {
          type: Sequelize.ENUM('text', 'image', 'video', 'audio', 'file', 'sticker', 'location', 'template', 'unsupported'),
          allowNull: false,
          defaultValue: 'text',
        },
        content: { type: Sequelize.TEXT, allowNull: true },
        media_url: { type: Sequelize.TEXT, allowNull: true },
        media_mime: { type: Sequelize.STRING(120), allowNull: true },
        metadata: { type: Sequelize.JSON, allowNull: true },
        platform_message_id: { type: Sequelize.STRING(191), allowNull: true },
        status: {
          type: Sequelize.ENUM('received', 'pending', 'sent', 'delivered', 'read', 'failed'),
          allowNull: false,
          defaultValue: 'received',
        },
        error: { type: Sequelize.TEXT, allowNull: true },
        sent_by: {
          type: Sequelize.INTEGER.UNSIGNED,
          allowNull: true,
          references: { model: 'users', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        sent_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      },
      { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' },
    );
    // Idempotency for webhooks: a platform message id can only be stored once
    await queryInterface.addIndex('messages', ['platform_message_id'], {
      unique: true,
      name: 'messages_platform_message_id_unique',
    });
    await queryInterface.addIndex('messages', ['conversation_id', 'id']);
    await queryInterface.addIndex('messages', ['conversation_id', 'direction', 'status']);
    await queryInterface.addIndex('messages', ['created_at']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('messages');
  },
};
