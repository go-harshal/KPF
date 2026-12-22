// The public facts about the business (logo, colours), read once per page render.
import { cache } from 'react';
import { bff } from './bff-instance.js';

export const publicContact = cache(() => bff.publicContact());
