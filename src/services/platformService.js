import * as messengerService from './messengerService.js';
import * as instagramService from './instagramService.js';
import * as whatsappService from './whatsappService.js';

const services = {
  messenger: messengerService,
  instagram: instagramService,
  whatsapp: whatsappService,
};

export function getPlatformService(platform) {
  const service = services[platform];
  if (!service) throw new Error(`Unsupported platform: ${platform}`);
  return service;
}
