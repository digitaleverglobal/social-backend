import { DataTypes, Model } from 'sequelize';
import bcrypt from 'bcrypt';

const SALT_ROUNDS = 12;

export default (sequelize) => {
  class User extends Model {
    static associate(models) {
      User.hasMany(models.Conversation, { foreignKey: 'assigned_to', as: 'assignedConversations' });
      User.hasMany(models.Message, { foreignKey: 'sent_by', as: 'sentMessages' });
      User.hasMany(models.Note, { foreignKey: 'user_id', as: 'notes' });
      User.hasMany(models.QuickReply, { foreignKey: 'created_by', as: 'quickReplies' });
      User.hasMany(models.RefreshToken, { foreignKey: 'user_id', as: 'refreshTokens' });
    }

    checkPassword(plain) {
      return bcrypt.compare(plain, this.password_hash);
    }

    toJSON() {
      const values = { ...this.get() };
      delete values.password_hash;
      delete values.password;
      return values;
    }
  }

  User.init(
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      name: { type: DataTypes.STRING(120), allowNull: false, validate: { notEmpty: true } },
      email: {
        type: DataTypes.STRING(190),
        allowNull: false,
        unique: true,
        validate: { isEmail: true },
        set(v) {
          this.setDataValue('email', String(v).trim().toLowerCase());
        },
      },
      password_hash: { type: DataTypes.STRING(100), allowNull: false },
      // Virtual plain-text password: hashed into password_hash by the beforeValidate hook
      password: { type: DataTypes.VIRTUAL },
      role: { type: DataTypes.ENUM('admin', 'agent'), allowNull: false, defaultValue: 'agent' },
      avatar_url: { type: DataTypes.STRING(500), allowNull: true },
      is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      last_seen_at: { type: DataTypes.DATE, allowNull: true },
    },
    {
      sequelize,
      modelName: 'User',
      tableName: 'users',
      underscored: true,
      hooks: {
        async beforeValidate(user) {
          if (user.password) {
            user.password_hash = await bcrypt.hash(user.password, SALT_ROUNDS);
            user.password = undefined;
          }
        },
      },
    },
  );

  return User;
};
