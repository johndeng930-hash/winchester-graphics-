"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be set.");
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false }
  });
  try {
    const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
    const products = JSON.parse(fs.readFileSync(path.join(__dirname, "products.json"), "utf8"));
    await pool.query(schema);
    for (const product of products) {
      await pool.query(
        `INSERT INTO products
           (id, name, category, price, image, badge, sizes, colors, added, featured, description, active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10,$11,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [product.id, product.name, product.category, product.price, product.image, product.badge,
          product.sizes, product.colors, product.added, product.featured, product.desc]
      );
    }
    console.log(`Database schema is ready; ${products.length} catalog products checked.`);
  } finally {
    await pool.end();
  }
}

main().catch(function (error) {
  console.error("Database setup failed:", error.message);
  process.exitCode = 1;
});
