require('dotenv').config();
const mysql = require('mysql2/promise');

const DB_NAME = process.env.DB_NAME || 'retail_store';
let pool;

async function initDatabase() {
  // 1) create the database if it does not exist
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
  });
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\``);
  await conn.end();

  // 2) connection pool
  pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
  });

  // 3) tables (order matters because of the foreign keys)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS Suppliers (
      SupplierID INT AUTO_INCREMENT PRIMARY KEY,
      SupplierName VARCHAR(100) NOT NULL,
      ContactNumber VARCHAR(20)
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS Products (
      ProductID INT AUTO_INCREMENT PRIMARY KEY,
      ProductName VARCHAR(100),
      Price DECIMAL(10,2) NOT NULL DEFAULT 0,
      StockQuantity INT NOT NULL DEFAULT 0,
      SupplierID INT,
      CONSTRAINT fk_products_supplier FOREIGN KEY (SupplierID)
        REFERENCES Suppliers(SupplierID)
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS Sales (
      SaleID INT AUTO_INCREMENT PRIMARY KEY,
      ProductID INT NOT NULL,
      QuantitySold INT NOT NULL,
      SaleDate DATE NOT NULL,
      CONSTRAINT fk_sales_product FOREIGN KEY (ProductID)
        REFERENCES Products(ProductID)
    )`);
  return pool;
}

const getPool = () => pool;
module.exports = { initDatabase, getPool, DB_NAME };
