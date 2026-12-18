CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('customer','seller','courier','admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending','blocked')),
  points INTEGER NOT NULL DEFAULT 0,
  lang TEXT NOT NULL DEFAULT 'tg',
  vehicle TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE cities (id SERIAL PRIMARY KEY, name_tg TEXT NOT NULL, name_ru TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT true);
CREATE TABLE districts (id SERIAL PRIMARY KEY, city_id INT NOT NULL REFERENCES cities(id) ON DELETE CASCADE, name_tg TEXT NOT NULL, name_ru TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT true, delivery_fee NUMERIC(10,2));
CREATE TABLE categories (
  id SERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name_tg TEXT NOT NULL, name_ru TEXT NOT NULL, icon TEXT,
  commission_pct NUMERIC(5,2), restricted BOOLEAN NOT NULL DEFAULT false, sort INT NOT NULL DEFAULT 0
);
CREATE TABLE images (id SERIAL PRIMARY KEY, mime TEXT NOT NULL, data BYTEA NOT NULL, owner_id INT REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE stores (
  id SERIAL PRIMARY KEY, owner_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT, category_id INT NOT NULL REFERENCES categories(id),
  district_id INT REFERENCES districts(id), address TEXT, phone TEXT, image_id INT REFERENCES images(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','suspended','rejected')),
  commission_pct NUMERIC(5,2), is_demo BOOLEAN NOT NULL DEFAULT false,
  subscription_plan TEXT, subscription_until DATE, promoted_until DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE products (
  id SERIAL PRIMARY KEY, store_id INT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  category_id INT NOT NULL REFERENCES categories(id),
  name_tg TEXT NOT NULL, name_ru TEXT NOT NULL, desc_tg TEXT, desc_ru TEXT,
  price NUMERIC(10,2) NOT NULL CHECK (price >= 0), discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 90),
  stock INT NOT NULL DEFAULT 0 CHECK (stock >= 0), image_id INT REFERENCES images(id) ON DELETE SET NULL,
  active BOOLEAN NOT NULL DEFAULT true, promoted_until DATE, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX products_store ON products(store_id);
CREATE INDEX products_cat ON products(category_id);
CREATE TABLE favorites (user_id INT REFERENCES users(id) ON DELETE CASCADE, product_id INT REFERENCES products(id) ON DELETE CASCADE, PRIMARY KEY(user_id, product_id));
CREATE TABLE cart_items (user_id INT REFERENCES users(id) ON DELETE CASCADE, product_id INT REFERENCES products(id) ON DELETE CASCADE, qty INT NOT NULL CHECK (qty > 0), PRIMARY KEY(user_id, product_id));
CREATE TABLE addresses (id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, label TEXT, district_id INT REFERENCES districts(id), street TEXT NOT NULL, details TEXT, phone TEXT);
CREATE TABLE promo_codes (
  id SERIAL PRIMARY KEY, code TEXT UNIQUE NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('percent','fixed')), value NUMERIC(10,2) NOT NULL,
  min_order NUMERIC(10,2) NOT NULL DEFAULT 0, max_uses INT, used INT NOT NULL DEFAULT 0, expires DATE, active BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE orders (
  id SERIAL PRIMARY KEY, customer_id INT NOT NULL REFERENCES users(id), store_id INT NOT NULL REFERENCES stores(id),
  courier_id INT REFERENCES users(id), group_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','preparing','ready','on_the_way','delivered','cancelled')),
  payment_method TEXT NOT NULL DEFAULT 'cod',
  address_text TEXT NOT NULL, address_phone TEXT, district_id INT REFERENCES districts(id), note TEXT,
  subtotal NUMERIC(12,2) NOT NULL, promo_code TEXT, promo_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  delivery_fee NUMERIC(12,2) NOT NULL, total NUMERIC(12,2) NOT NULL,
  commission_pct NUMERIC(5,2) NOT NULL, commission_amount NUMERIC(12,2) NOT NULL,
  seller_payout NUMERIC(12,2) NOT NULL, courier_earning NUMERIC(12,2) NOT NULL,
  cash_collected BOOLEAN NOT NULL DEFAULT false, cash_remitted BOOLEAN NOT NULL DEFAULT false, seller_settled BOOLEAN NOT NULL DEFAULT false,
  points_awarded INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), delivered_at TIMESTAMPTZ
);
CREATE INDEX orders_customer ON orders(customer_id); CREATE INDEX orders_store ON orders(store_id); CREATE INDEX orders_courier ON orders(courier_id);
CREATE TABLE order_items (id SERIAL PRIMARY KEY, order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, product_id INT REFERENCES products(id) ON DELETE SET NULL, name TEXT NOT NULL, unit_price NUMERIC(10,2) NOT NULL, qty INT NOT NULL);
CREATE TABLE order_events (id SERIAL PRIMARY KEY, order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, status TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE reviews (id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE, order_id INT REFERENCES orders(id), rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5), comment TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(user_id, product_id));
CREATE TABLE notifications (id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, body TEXT, read BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE banners (id SERIAL PRIMARY KEY, title_tg TEXT NOT NULL, title_ru TEXT NOT NULL, image_id INT REFERENCES images(id) ON DELETE SET NULL, link TEXT, active BOOLEAN NOT NULL DEFAULT true, sort INT NOT NULL DEFAULT 0);
CREATE TABLE expenses (id SERIAL PRIMARY KEY, title TEXT NOT NULL, amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0), spent_on DATE NOT NULL DEFAULT CURRENT_DATE);
CREATE TABLE ad_revenue (id SERIAL PRIMARY KEY, store_id INT REFERENCES stores(id) ON DELETE SET NULL, kind TEXT NOT NULL, amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0), created_at DATE NOT NULL DEFAULT CURRENT_DATE);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE payments (id SERIAL PRIMARY KEY, order_id INT REFERENCES orders(id), provider TEXT NOT NULL, status TEXT NOT NULL, external_ref TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
