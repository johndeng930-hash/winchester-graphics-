"use strict";

const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");

const app = express();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 5000
});

app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "32kb" }));
app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 }));

function fail(res, status, message) {
  return res.status(status).json({ error: message });
}

function tokenFor(user) {
  return jwt.sign(
    { sub: String(user.id), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "7d", issuer: "winchester-graphics" }
  );
}

function safeUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    town: user.town,
    role: user.role
  };
}

function authenticate(req, res, next) {
  const header = req.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return fail(res, 401, "Please log in to continue.");
  try {
    req.auth = jwt.verify(match[1], process.env.JWT_SECRET, { issuer: "winchester-graphics" });
    return next();
  } catch (error) {
    return fail(res, 401, "Your session has expired. Please log in again.");
  }
}

function authenticateOptional(req, res, next) {
  const header = req.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return next();
  try {
    req.auth = jwt.verify(match[1], process.env.JWT_SECRET, { issuer: "winchester-graphics" });
    return next();
  } catch (error) {
    return fail(res, 401, "Your session has expired. Please log in again.");
  }
}

function adminOnly(req, res, next) {
  if (!req.auth || req.auth.role !== "admin") return fail(res, 403, "Administrator access required.");
  return next();
}

function validProduct(input) {
  return input && typeof input.id === "string" && /^[a-z0-9][a-z0-9-]{1,79}$/i.test(input.id) &&
    typeof input.name === "string" && input.name.trim().length > 0 &&
    ["football", "basketball", "tshirts", "laawah"].includes(input.category) &&
    Number.isFinite(Number(input.price)) && Number(input.price) >= 0 &&
    typeof input.image === "string" && Array.isArray(input.sizes) && Array.isArray(input.colors);
}

app.get("/api/health", async function (req, res) {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  } catch (error) {
    console.error("Health check failed:", error.message);
    fail(res, 503, "Database is not available.");
  }
});

app.get("/api/products", async function (req, res) {
  try {
    const values = [];
    let where = "WHERE active = TRUE";
    if (req.query.category) {
      values.push(req.query.category);
      where += " AND category = $1";
    }
    const result = await pool.query(
      `SELECT id, name, category, price, image, badge, sizes, colors, added,
              featured, description AS desc
       FROM products ${where} ORDER BY featured DESC, added DESC, name ASC`,
      values
    );
    res.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    res.json({ products: result.rows });
  } catch (error) {
    console.error("Product listing failed:", error.message);
    fail(res, 503, "Product catalog is temporarily unavailable.");
  }
});

app.get("/api/products/:id", async function (req, res) {
  try {
    const result = await pool.query(
      `SELECT id, name, category, price, image, badge, sizes, colors, added,
              featured, description AS desc
       FROM products WHERE id = $1 AND active = TRUE`,
      [req.params.id]
    );
    if (!result.rowCount) return fail(res, 404, "Product not found.");
    res.json({ product: result.rows[0] });
  } catch (error) {
    console.error("Product lookup failed:", error.message);
    fail(res, 503, "Product details are temporarily unavailable.");
  }
});

app.post("/api/auth/signup", async function (req, res) {
  const { email, password, name, phone = "", town = "" } = req.body || {};
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== "string" || password.length < 10 ||
      password.length > 200 || typeof name !== "string" || !name.trim()) {
    return fail(res, 400, "Provide a valid email, name, and password of at least 10 characters.");
  }
  try {
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      `INSERT INTO customers (email, name, phone, town, password_hash)
       VALUES (lower($1), $2, $3, $4, $5)
       RETURNING id, email, name, phone, town, role`,
      [email.trim(), name.trim(), String(phone).slice(0, 40), String(town).slice(0, 100), hash]
    );
    const user = result.rows[0];
    res.status(201).json({ token: tokenFor(user), user: safeUser(user) });
  } catch (error) {
    if (error.code === "23505") return fail(res, 409, "An account with that email already exists.");
    console.error("Account registration failed:", error.message);
    fail(res, 503, "Could not create your account right now.");
  }
});

app.post("/api/auth/login", async function (req, res) {
  const { email, password } = req.body || {};
  if (typeof email !== "string" || typeof password !== "string") {
    return fail(res, 400, "Enter your email and password.");
  }
  try {
    const result = await pool.query(
      "SELECT id, email, name, phone, town, role, password_hash FROM customers WHERE email = lower($1)",
      [email.trim()]
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return fail(res, 401, "Email or password is incorrect.");
    }
    res.json({ token: tokenFor(user), user: safeUser(user) });
  } catch (error) {
    console.error("Login failed:", error.message);
    fail(res, 503, "Login is temporarily unavailable.");
  }
});

app.get("/api/auth/me", authenticate, async function (req, res) {
  try {
    const result = await pool.query(
      "SELECT id, email, name, phone, town, role FROM customers WHERE id = $1",
      [req.auth.sub]
    );
    if (!result.rowCount) return fail(res, 401, "Account not found.");
    res.json({ user: safeUser(result.rows[0]) });
  } catch (error) {
    console.error("Account lookup failed:", error.message);
    fail(res, 503, "Account details are temporarily unavailable.");
  }
});

app.patch("/api/auth/me", authenticate, async function (req, res) {
  const { name, phone = "", town = "" } = req.body || {};
  if (typeof name !== "string" || !name.trim()) return fail(res, 400, "Enter your name.");
  try {
    const result = await pool.query(
      `UPDATE customers SET name = $1, phone = $2, town = $3
       WHERE id = $4 RETURNING id, email, name, phone, town, role`,
      [name.trim(), String(phone).slice(0, 40), String(town).slice(0, 100), req.auth.sub]
    );
    if (!result.rowCount) return fail(res, 404, "Account not found.");
    res.json({ user: safeUser(result.rows[0]) });
  } catch (error) {
    console.error("Account update failed:", error.message);
    fail(res, 503, "Could not update your account right now.");
  }
});

app.post("/api/orders", authenticateOptional, async function (req, res) {
  const { items, customer } = req.body || {};
  if (!Array.isArray(items) || !items.length || items.length > 50) {
    return fail(res, 400, "An order must contain between 1 and 50 items.");
  }
  if (!customer || typeof customer.name !== "string" || !customer.name.trim() ||
      typeof customer.phone !== "string" || !customer.phone.trim() ||
      typeof customer.town !== "string" || !customer.town.trim()) {
    return fail(res, 400, "Provide your name, phone number, and delivery town.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let total = 0;
    const rows = [];
    for (const item of items) {
      if (!item || typeof item.id !== "string" || !Number.isInteger(item.qty) ||
          item.qty < 1 || item.qty > 99 || typeof item.size !== "string" ||
          typeof item.color !== "string") {
        await client.query("ROLLBACK");
        return fail(res, 400, "One or more order items are invalid.");
      }
      const productResult = await client.query(
        "SELECT id, name, price, sizes, colors FROM products WHERE id = $1 AND active = TRUE",
        [item.id]
      );
      const product = productResult.rows[0];
      if (!product || !product.sizes.includes(item.size) || !product.colors.includes(item.color)) {
        await client.query("ROLLBACK");
        return fail(res, 400, "A product, size, or colour is no longer available.");
      }
      const price = Number(product.price);
      total += price * item.qty;
      rows.push({ product, size: item.size, color: item.color, qty: item.qty, price });
    }
    const orderResult = await client.query(
      `INSERT INTO orders (customer_id, customer_name, customer_email, customer_phone, delivery_town, total)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, total, status, created_at`,
      [req.auth ? req.auth.sub : null, customer.name.trim(), customer.email || null,
        customer.phone.trim(), customer.town.trim(), total]
    );
    const order = orderResult.rows[0];
    for (const row of rows) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, size, color, quantity, unit_price)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [order.id, row.product.id, row.product.name, row.size, row.color, row.qty, row.price]
      );
    }
    await client.query("COMMIT");
    res.status(201).json({ order });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Order submission failed:", error.message);
    fail(res, 503, "Could not save your order right now.");
  } finally {
    client.release();
  }
});

app.post("/api/admin/bootstrap", async function (req, res) {
  const { email, bootstrapToken } = req.body || {};
  if (!process.env.ADMIN_BOOTSTRAP_TOKEN || bootstrapToken !== process.env.ADMIN_BOOTSTRAP_TOKEN ||
      typeof email !== "string" || email.toLowerCase() !== (process.env.ADMIN_EMAIL || "").toLowerCase()) {
    return fail(res, 403, "Administrator setup is not authorized.");
  }
  try {
    const result = await pool.query(
      "UPDATE customers SET role = 'admin' WHERE email = lower($1) RETURNING id, email, name, phone, town, role",
      [email.trim()]
    );
    if (!result.rowCount) return fail(res, 404, "Create a customer account with the configured admin email first.");
    res.json({ user: safeUser(result.rows[0]) });
  } catch (error) {
    console.error("Admin bootstrap failed:", error.message);
    fail(res, 503, "Administrator setup failed.");
  }
});

app.get("/api/admin/orders", authenticate, adminOnly, async function (req, res) {
  try {
    const result = await pool.query(
      `SELECT o.id, o.customer_name, o.customer_email, o.customer_phone, o.delivery_town,
              o.total, o.status, o.created_at,
              COALESCE(json_agg(json_build_object(
                'name', i.product_name, 'size', i.size, 'color', i.color,
                'quantity', i.quantity, 'price', i.unit_price
              )) FILTER (WHERE i.id IS NOT NULL), '[]') AS items
       FROM orders o LEFT JOIN order_items i ON i.order_id = o.id
       GROUP BY o.id ORDER BY o.created_at DESC LIMIT 200`
    );
    res.json({ orders: result.rows });
  } catch (error) {
    console.error("Admin order listing failed:", error.message);
    fail(res, 503, "Orders are temporarily unavailable.");
  }
});

app.patch("/api/admin/orders/:id", authenticate, adminOnly, async function (req, res) {
  const statuses = ["pending", "confirmed", "fulfilled", "cancelled"];
  if (!statuses.includes(req.body && req.body.status)) return fail(res, 400, "Invalid order status.");
  try {
    const result = await pool.query(
      "UPDATE orders SET status = $1 WHERE id = $2 RETURNING id, status",
      [req.body.status, req.params.id]
    );
    if (!result.rowCount) return fail(res, 404, "Order not found.");
    res.json({ order: result.rows[0] });
  } catch (error) {
    console.error("Order status update failed:", error.message);
    fail(res, 503, "Could not update order status.");
  }
});

app.get("/api/admin/products", authenticate, adminOnly, async function (req, res) {
  try {
    const result = await pool.query(
      `SELECT id, name, category, price, image, badge, sizes, colors, added,
              featured, description AS desc, active
       FROM products ORDER BY name`
    );
    res.json({ products: result.rows });
  } catch (error) {
    console.error("Admin product listing failed:", error.message);
    fail(res, 503, "Products are temporarily unavailable.");
  }
});

app.put("/api/admin/products/:id", authenticate, adminOnly, async function (req, res) {
  const product = Object.assign({}, req.body, { id: req.params.id });
  if (!validProduct(product)) return fail(res, 400, "Product data is invalid.");
  try {
    const result = await pool.query(
      `INSERT INTO products
         (id, name, category, price, image, badge, sizes, colors, added, featured, description, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::date,CURRENT_DATE),$10,$11,TRUE)
       ON CONFLICT (id) DO UPDATE SET
         name=EXCLUDED.name, category=EXCLUDED.category, price=EXCLUDED.price,
         image=EXCLUDED.image, badge=EXCLUDED.badge, sizes=EXCLUDED.sizes,
         colors=EXCLUDED.colors, added=EXCLUDED.added, featured=EXCLUDED.featured,
         description=EXCLUDED.description, active=TRUE
       RETURNING id, name, category, price, image, badge, sizes, colors, added,
                 featured, description AS desc, active`,
      [product.id, product.name.trim(), product.category, Number(product.price), product.image,
        String(product.badge || ""), product.sizes, product.colors, product.added || null,
        Boolean(product.featured), String(product.desc || "")]
    );
    res.json({ product: result.rows[0] });
  } catch (error) {
    console.error("Product save failed:", error.message);
    fail(res, 503, "Could not save the product.");
  }
});

app.delete("/api/admin/products/:id", authenticate, adminOnly, async function (req, res) {
  try {
    const result = await pool.query(
      "UPDATE products SET active = FALSE WHERE id = $1 AND active = TRUE RETURNING id",
      [req.params.id]
    );
    if (!result.rowCount) return fail(res, 404, "Product not found.");
    res.json({ deleted: true });
  } catch (error) {
    console.error("Product archive failed:", error.message);
    fail(res, 503, "Could not archive the product.");
  }
});

app.use(function (req, res) {
  fail(res, 404, "API endpoint not found.");
});

module.exports = app;
