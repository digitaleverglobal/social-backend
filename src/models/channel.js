import { DataTypes, Model } from 'sequelize';
import { encrypt, decrypt } from '../utils/crypto.js';

export const PLATFORMS = ['messenger', 'instagram', 'whatsapp'];

export default (sequelize) => {
  class Channel extends Model {
    static associate(models) {
      Channel.hasMany(models.Contact, { foreignKey: 'channel_id', as: 'contacts' });
      Channel.hasMany(models.Conversation, { foreignKey: 'channel_id', as: 'conversations' });
      Channel.belongsTo(models.User, { foreignKey: 'created_by', as: 'creator' });
    }

    /** Decrypted access token — server side only, never serialized. */
    getAccessToken() {
      return decrypt(this.encrypted_token);
    }

    setAccessToken(token) {
      this.encrypted_token = encrypt(token);
    }

    toJSON() {
      const values = { ...this.get() };
      values.has_token = Boolean(values.encrypted_token);
      delete values.encrypted_token;
      return values;
    }
  }

  Channel.init(
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      platform: { type: DataTypes.ENUM(...PLATFORMS), allowNull: false },
      // Messenger: Page ID · Instagram: IG professional account ID · WhatsApp: phone_number_id
      external_id: { type: DataTypes.STRING(64), allowNull: false },
      name: { type: DataTypes.STRING(150), allowNull: false },
      encrypted_token: { type: DataTypes.TEXT, allowNull: false },
      // Extra platform settings: { waba_id, page_id, graph_host, display_phone_number, username }
      meta: { type: DataTypes.JSON, allowNull: true },
      status: { type: DataTypes.ENUM('active', 'inactive', 'error'), allowNull: false, defaultValue: 'active' },
      last_error: { type: DataTypes.TEXT, allowNull: true },
      created_by: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    {
      sequelize,
      modelName: 'Channel',
      tableName: 'channels',
      underscored: true,
      indexes: [{ unique: true, fields: ['platform', 'external_id'] }],
    },
  );

  return Channel;
};
