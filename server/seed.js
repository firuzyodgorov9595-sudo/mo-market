import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { q } from './db.js';

const CATS = [
  ['restaurants', 'Тарабхонаҳо', 'Рестораны', '🍽️', false],
  ['groceries', 'Озуқаворӣ', 'Продукты', '🛒', false],
  ['electronics', 'Электроника', 'Электроника', '📱', false],
  ['clothing', 'Либос', 'Одежда', '👕', false],
  ['furniture', 'Мебел', 'Мебель', '🛋️', false],
  ['pharmacy', 'Дорухонаҳо', 'Аптеки', '💊', true],
  ['flowers', 'Гулҳо', 'Цветы', '💐', false],
  ['services', 'Хизматрасониҳои маҳаллӣ', 'Местные услуги', '🛠️', false],
];
const SETTINGS = {
  app_name: 'MO MARKET', currency: 'TJS', default_commission_pct: '10', base_delivery_fee: '10',
  courier_share_pct: '80', points_per_10_tjs: '1', pharmacy_enabled: 'false', languages: 'tg,ru', default_lang: 'tg',
  support_phone: '', loyalty_enabled: 'true',
};

export async function seed() {
  for (const [i, c] of CATS.entries()) {
    await q(`INSERT INTO categories(slug,name_tg,name_ru,icon,restricted,sort) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (slug) DO NOTHING`, [c[0], c[1], c[2], c[3], c[4], i]);
  }
  for (const [k, v] of Object.entries(SETTINGS)) await q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT DO NOTHING', [k, v]);

  if (!(await q('SELECT 1 FROM cities LIMIT 1')).rowCount) {
    const c = (await q(`INSERT INTO cities(name_tg,name_ru) VALUES('Хатлон','Хатлон') RETURNING id`)).rows[0];
    await q(`INSERT INTO districts(city_id,name_tg,name_ru) VALUES($1,'Ноҳияи Ҷалолиддини Балхӣ','район Джалолиддини Балхи')`, [c.id]);
  }

  // Admin only from environment; never hardcoded. The environment is the source of truth for
  // the seeded account: a changed ADMIN_PASSWORD is applied on the next start and clears any lockout.
  const norm = (v) => (v || '').trim().replace(/^["']|["']$/g, '');
  const phone = norm(process.env.ADMIN_PHONE).replace(/[\s()-]/g, ''), pass = norm(process.env.ADMIN_PASSWORD);
  if (phone && pass) {
    if (pass.length < 10) console.warn('ADMIN_PASSWORD must be at least 10 characters; admin not seeded');
    else {
      const ex = (await q('SELECT id, role, password_hash FROM users WHERE phone=$1', [phone])).rows[0];
      if (!ex) {
        await q(`INSERT INTO users(name,phone,password_hash,role,admin_role) VALUES('Administrator',$1,$2,'admin','super_admin')`, [phone, await bcrypt.hash(pass, 12)]);
        console.log('admin account created from environment');
      } else if (ex.role !== 'admin' || !(await bcrypt.compare(pass, ex.password_hash))) {
        await q(`UPDATE users SET role='admin', admin_role=COALESCE(admin_role,'super_admin'), status='active', password_hash=$2, failed_logins=0, locked_until=NULL WHERE id=$1`, [ex.id, await bcrypt.hash(pass, 12)]);
        console.log('admin account synced from environment');
      }
    }
  } else if (!(await q('SELECT 1 FROM users WHERE role=\'admin\'')).rowCount) {
    console.warn('No admin exists: set ADMIN_PHONE and ADMIN_PASSWORD to create one.');
  }

  // Clearly labeled demo restaurant with sample products (no login possible).
  if (!(await q('SELECT 1 FROM stores WHERE is_demo')).rowCount) {
    const owner = (await q(`INSERT INTO users(name,phone,password_hash,role) VALUES('MO FOOD demo owner','demo-mofood',$1,'seller') RETURNING id`, [await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10)])).rows[0];
    const cat = (await q(`SELECT id FROM categories WHERE slug='restaurants'`)).rows[0];
    const d = (await q('SELECT id FROM districts LIMIT 1')).rows[0];
    const s = (await q(`INSERT INTO stores(owner_id,name,description,category_id,district_id,status,is_demo) VALUES($1,'MO FOOD (ДЕМО / НАМОИШӢ)','Демонстрационный ресторан для тестирования. Не является реальным заведением. / Тарабхонаи намоишӣ барои санҷиш.',$2,$3,'approved',true) RETURNING id`, [owner.id, cat.id, d.id])).rows[0];
    const items = [
      ['Палав (демо)', 'Палов (демо)', 35, 0, 50], ['Самбуса (демо)', 'Самса (демо)', 8, 10, 100],
      ['Шашлик (демо)', 'Шашлык (демо)', 25, 0, 40], ['Лағмон (демо)', 'Лагман (демо)', 28, 15, 30], ['Чой (демо)', 'Чай (демо)', 5, 0, 200],
    ];
    for (const [tg, ru, price, disc, stock] of items) {
      await q(`INSERT INTO products(store_id,category_id,name_tg,name_ru,desc_tg,desc_ru,price,discount_pct,stock) VALUES($1,$2,$3,$4,'Маҳсулоти намоишӣ','Демонстрационный товар',$5,$6,$7)`, [s.id, cat.id, tg, ru, price, disc, stock]);
    }
  }
}
