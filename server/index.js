import { createApp } from './app.js';
import { migrate } from './migrate.js';
import { seed } from './seed.js';

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) { console.error('JWT_SECRET is required'); process.exit(1); }
await migrate();
await seed();
const port = process.env.PORT || 8080;
createApp().listen(port, '0.0.0.0', () => console.log('MO MARKET listening on', port));
