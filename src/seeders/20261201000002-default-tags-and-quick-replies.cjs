'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const now = new Date();
    const tags = [
      { name: 'Sales', color: '#10b981' },
      { name: 'Support', color: '#3b82f6' },
      { name: 'Urgent', color: '#ef4444' },
      { name: 'VIP', color: '#f59e0b' },
    ];
    const quickReplies = [
      { shortcut: 'hello', title: 'Greeting', body: 'Hi there! 👋 Thanks for reaching out. How can I help you today?' },
      { shortcut: 'wait', title: 'Please wait', body: 'Thanks for your patience — let me check that for you and get right back to you.' },
      { shortcut: 'thanks', title: 'Closing', body: 'Glad I could help! Is there anything else I can do for you?' },
    ];

    const [existingTags] = await queryInterface.sequelize.query('SELECT name FROM tags');
    const tagNames = new Set(existingTags.map((t) => t.name));
    const newTags = tags.filter((t) => !tagNames.has(t.name)).map((t) => ({ ...t, created_at: now, updated_at: now }));
    if (newTags.length) await queryInterface.bulkInsert('tags', newTags);

    const [existingQr] = await queryInterface.sequelize.query('SELECT shortcut FROM quick_replies');
    const shortcuts = new Set(existingQr.map((q) => q.shortcut));
    const newQr = quickReplies
      .filter((q) => !shortcuts.has(q.shortcut))
      .map((q) => ({ ...q, created_at: now, updated_at: now }));
    if (newQr.length) await queryInterface.bulkInsert('quick_replies', newQr);
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('quick_replies', { shortcut: ['hello', 'wait', 'thanks'] });
    await queryInterface.bulkDelete('tags', { name: ['Sales', 'Support', 'Urgent', 'VIP'] });
  },
};
