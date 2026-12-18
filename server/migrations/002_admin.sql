ALTER TABLE users ADD COLUMN admin_role TEXT CHECK (admin_role IN ('super_admin','operations','finance','support'));
UPDATE users SET admin_role='super_admin' WHERE role='admin';
ALTER TABLE users ADD COLUMN failed_logins INT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN last_login TIMESTAMPTZ;
ALTER TABLE stores ADD COLUMN verified BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE stores ADD COLUMN verified_at TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN amount NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE UNIQUE INDEX payments_order_provider ON payments(order_id, provider);
INSERT INTO payments(order_id, provider, status, amount, created_at)
  SELECT id, 'cod', CASE WHEN cash_remitted THEN 'remitted' WHEN cash_collected THEN 'collected' WHEN status='cancelled' THEN 'void' ELSE 'pending' END, total, created_at FROM orders ON CONFLICT DO NOTHING;
CREATE TABLE settlements (
  id SERIAL PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('seller_payout','courier_cash')),
  store_id INT REFERENCES stores(id), courier_id INT REFERENCES users(id),
  amount NUMERIC(12,2) NOT NULL, orders_count INT NOT NULL, note TEXT,
  created_by INT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY, actor_id INT REFERENCES users(id) ON DELETE SET NULL, actor_name TEXT,
  action TEXT NOT NULL, entity TEXT, entity_id TEXT, meta JSONB, ip TEXT, at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_at ON audit_logs(at DESC);
CREATE TABLE support_tickets (
  id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, order_id INT REFERENCES orders(id) ON DELETE SET NULL,
  subject TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE support_messages (
  id SERIAL PRIMARY KEY, ticket_id INT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_id INT NOT NULL REFERENCES users(id), from_staff BOOLEAN NOT NULL DEFAULT false, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE points_log (id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, delta INT NOT NULL, reason TEXT, by_admin INT REFERENCES users(id), at TIMESTAMPTZ NOT NULL DEFAULT now());
