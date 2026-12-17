require('dotenv').config();
const express = require('express');
const { escapeId, escape } = require('mysql2');
const { initDatabase, getPool, DB_NAME } = require('./db');

const app = express();
app.use(express.json());

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const db = () => getPool();
const isPosInt = (v) => Number.isInteger(Number(v)) && Number(v) > 0;
const bad = (res, msg) => res.status(400).json({ error: msg });


app.post('/products', wrap(async (req, res) => {
  const { ProductName, Price, StockQuantity, SupplierID } = req.body;
  if (!ProductName) return bad(res, 'ProductName is required');
  if (isNaN(Price) || Price < 0) return bad(res, 'Price must be a non-negative number');
  if (!Number.isInteger(StockQuantity) || StockQuantity < 0) return bad(res, 'StockQuantity must be a non-negative integer');
  const [r] = await db().query(
    'INSERT INTO Products (ProductName, Price, StockQuantity, SupplierID) VALUES (?,?,?,?)',
    [ProductName, Price, StockQuantity, SupplierID ?? null]);
  res.status(201).json({ ProductID: r.insertId, ProductName, Price, StockQuantity, SupplierID: SupplierID ?? null });
}));

app.get('/products', wrap(async (req, res) => {
  const [rows] = await db().query('SELECT * FROM Products');
  res.json(rows);
}));

app.get('/products/:id', wrap(async (req, res) => {
  const [rows] = await db().query('SELECT * FROM Products WHERE ProductID = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Product not found' });
  res.json(rows[0]);
}));

app.put('/products/:id', wrap(async (req, res) => {
  const allowed = ['ProductName', 'Price', 'StockQuantity', 'SupplierID', 'Category'];
  const fields = Object.keys(req.body).filter((k) => allowed.includes(k));
  if (!fields.length) return bad(res, `Send at least one of: ${allowed.join(', ')}`);
  const sql = `UPDATE Products SET ${fields.map((f) => `${escapeId(f)} = ?`).join(', ')} WHERE ProductID = ?`;
  const [r] = await db().query(sql, [...fields.map((f) => req.body[f]), req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Product not found' });
  res.json({ message: 'Product updated' });
}));

app.delete('/products/:id', wrap(async (req, res) => {
  const [r] = await db().query('DELETE FROM Products WHERE ProductID = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Product not found' });
  res.json({ message: 'Product deleted' });
}));


app.post('/suppliers', wrap(async (req, res) => {
  const { SupplierName, ContactNumber } = req.body;
  if (!SupplierName) return bad(res, 'SupplierName is required');
  const [r] = await db().query('INSERT INTO Suppliers (SupplierName, ContactNumber) VALUES (?,?)',
    [SupplierName, ContactNumber ?? null]);
  res.status(201).json({ SupplierID: r.insertId, SupplierName, ContactNumber: ContactNumber ?? null });
}));

app.get('/suppliers', wrap(async (req, res) => {
  const [rows] = await db().query('SELECT * FROM Suppliers');
  res.json(rows);
}));

app.put('/suppliers/:id', wrap(async (req, res) => {
  const fields = ['SupplierName', 'ContactNumber'].filter((k) => k in req.body);
  if (!fields.length) return bad(res, 'Send SupplierName and/or ContactNumber');
  const sql = `UPDATE Suppliers SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE SupplierID = ?`;
  const [r] = await db().query(sql, [...fields.map((f) => req.body[f]), req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Supplier not found' });
  res.json({ message: 'Supplier updated' });
}));

app.delete('/suppliers/:id', wrap(async (req, res) => {
  const [r] = await db().query('DELETE FROM Suppliers WHERE SupplierID = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Supplier not found' });
  res.json({ message: 'Supplier deleted' });
}));


app.post('/sales', wrap(async (req, res) => {
  const { ProductID, QuantitySold } = req.body;
  const SaleDate = req.body.SaleDate || new Date().toISOString().slice(0, 10);
  if (!isPosInt(ProductID)) return bad(res, 'ProductID must be a positive integer');
  if (!isPosInt(QuantitySold)) return bad(res, 'QuantitySold must be a positive integer');

  const conn = await db().getConnection();
  try {
    await conn.beginTransaction();
    const [p] = await conn.query('SELECT StockQuantity FROM Products WHERE ProductID = ? FOR UPDATE', [ProductID]);
    if (!p.length) { await conn.rollback(); return res.status(404).json({ error: 'Product not found' }); }
    if (p[0].StockQuantity < QuantitySold) { await conn.rollback(); return bad(res, 'Not enough stock'); }
    const [r] = await conn.query('INSERT INTO Sales (ProductID, QuantitySold, SaleDate) VALUES (?,?,?)',
      [ProductID, QuantitySold, SaleDate]);
    await conn.query('UPDATE Products SET StockQuantity = StockQuantity - ? WHERE ProductID = ?', [QuantitySold, ProductID]);
    await conn.commit();
    res.status(201).json({ SaleID: r.insertId, ProductID, QuantitySold, SaleDate });
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}));

app.get('/sales', wrap(async (req, res) => {
  const [rows] = await db().query('SELECT * FROM Sales');
  res.json(rows);
}));

app.get('/sales/product/:productId', wrap(async (req, res) => {
  const [rows] = await db().query('SELECT * FROM Sales WHERE ProductID = ?', [req.params.productId]);
  res.json(rows);
}));


const requireAdmin = (req, res, next) => {
  if (!process.env.ADMIN_KEY || req.get('x-admin-key') !== process.env.ADMIN_KEY)
    return res.status(401).json({ error: 'Admin key required (x-admin-key header)' });
  next();
};

const hasColumn = async (table, col) => {
  const [r] = await db().query(
    'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [table, col]);
  return r.length > 0;
};

app.post('/admin/schema/products/category', requireAdmin, wrap(async (req, res) => {
  if (await hasColumn('Products', 'Category')) return res.status(409).json({ error: 'Category already exists' });
  await db().query('ALTER TABLE Products ADD COLUMN Category VARCHAR(50)');
  res.json({ message: 'Category column added' });
}));

app.delete('/admin/schema/products/category', requireAdmin, wrap(async (req, res) => {
  if (!(await hasColumn('Products', 'Category'))) return res.status(404).json({ error: 'Category does not exist' });
  await db().query('ALTER TABLE Products DROP COLUMN Category');
  res.json({ message: 'Category column removed' });
}));

app.patch('/admin/schema/suppliers/contact-number', requireAdmin, wrap(async (req, res) => {
  await db().query('ALTER TABLE Suppliers MODIFY ContactNumber VARCHAR(15)');
  res.json({ message: 'ContactNumber is now VARCHAR(15)' });
}));

app.patch('/admin/schema/products/product-name-not-null', requireAdmin, wrap(async (req, res) => {
  await db().query('ALTER TABLE Products MODIFY ProductName VARCHAR(100) NOT NULL');
  res.json({ message: 'ProductName is now NOT NULL' });
}));


app.post('/seed', wrap(async (req, res) => {
  const conn = await db().getConnection();
  try {
    await conn.beginTransaction();
    let [s] = await conn.query("SELECT SupplierID FROM Suppliers WHERE SupplierName = 'FreshFoods'");
    let supplierId = s.length ? s[0].SupplierID
      : (await conn.query('INSERT INTO Suppliers (SupplierName, ContactNumber) VALUES (?,?)', ['FreshFoods', '01001234567']))[0].insertId;

    const items = [['Milk', 15.0, 50], ['Bread', 10.0, 30], ['Eggs', 20.0, 40]];
    const ids = {};
    for (const [name, price, stock] of items) {
      const [ex] = await conn.query('SELECT ProductID FROM Products WHERE ProductName = ?', [name]);
      ids[name] = ex.length ? ex[0].ProductID
        : (await conn.query('INSERT INTO Products (ProductName, Price, StockQuantity, SupplierID) VALUES (?,?,?,?)',
            [name, price, stock, supplierId]))[0].insertId;
    }
    const [sale] = await conn.query('SELECT 1 FROM Sales WHERE ProductID = ? AND SaleDate = ?', [ids.Milk, '2025-05-20']);
    if (!sale.length)
      await conn.query('INSERT INTO Sales (ProductID, QuantitySold, SaleDate) VALUES (?,?,?)', [ids.Milk, 2, '2025-05-20']);
    await conn.commit();
    res.status(201).json({ message: 'Seed data inserted', supplierId, products: ids });
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}));


  const [r] = await db().query("UPDATE Products SET Price = 25.00 WHERE ProductName = 'Bread'");
  if (!r.affectedRows) return res.status(404).json({ error: "Product 'Bread' not found" });
  res.json({ message: "Bread price updated to 25.00" });
}));

app.delete('/products/name/eggs', wrap(async (req, res) => {
  const [r] = await db().query("DELETE FROM Products WHERE ProductName = 'Eggs'");
  if (!r.affectedRows) return res.status(404).json({ error: "Product 'Eggs' not found" });
  res.json({ message: "Product 'Eggs' deleted" });
}));


app.get('/reports/total-sold-per-product', wrap(async (req, res) => {
  const [rows] = await db().query(`
    SELECT p.ProductID, p.ProductName, COALESCE(SUM(s.QuantitySold), 0) AS TotalSold
    FROM Products p LEFT JOIN Sales s ON s.ProductID = p.ProductID
    GROUP BY p.ProductID, p.ProductName`);
  res.json(rows);
}));


app.get('/reports/highest-stock', wrap(async (req, res) => {
  const [rows] = await db().query(
    'SELECT * FROM Products WHERE StockQuantity = (SELECT MAX(StockQuantity) FROM Products)');
  res.json(rows);
}));


app.get('/reports/suppliers-starting-with-f', wrap(async (req, res) => {
  const [rows] = await db().query("SELECT * FROM Suppliers WHERE SupplierName LIKE 'F%'");
  res.json(rows);
}));


app.get('/reports/never-sold', wrap(async (req, res) => {
  const [rows] = await db().query(`
    SELECT p.* FROM Products p
    LEFT JOIN Sales s ON s.ProductID = p.ProductID
    WHERE s.SaleID IS NULL`);
  res.json(rows);
}));


app.get('/reports/sales-details', wrap(async (req, res) => {
  const [rows] = await db().query(`
    SELECT p.ProductName, s.QuantitySold, s.SaleDate
    FROM Sales s INNER JOIN Products p ON p.ProductID = s.ProductID
    ORDER BY s.SaleDate`);
  res.json(rows);
}));


const userHost = () => {
  const h = process.env.STORE_MANAGER_HOST || 'localhost';
  if (!/^[\w.%-]+$/.test(h)) throw new Error('Invalid STORE_MANAGER_HOST');
  return h;
};
const acct = () => `'store_manager'@${escape(userHost())}`;
const dbId = () => escapeId(DB_NAME);


app.post('/admin/users/store-manager', requireAdmin, wrap(async (req, res) => {
  const password = req.body.password || process.env.STORE_MANAGER_PASSWORD;
  if (!password) return bad(res, 'Provide a password (body or STORE_MANAGER_PASSWORD)');
  await db().query(`CREATE USER IF NOT EXISTS ${acct()} IDENTIFIED BY ${escape(password)}`);
  await db().query(`GRANT SELECT, INSERT, UPDATE ON ${dbId()}.* TO ${acct()}`);
  res.status(201).json({ message: 'store_manager created with SELECT, INSERT, UPDATE' });
}));


app.delete('/admin/users/store-manager/update', requireAdmin, wrap(async (req, res) => {
  await db().query(`REVOKE UPDATE ON ${dbId()}.* FROM ${acct()}`);
  res.json({ message: 'UPDATE revoked from store_manager' });
}));


app.post('/admin/users/store-manager/delete-on-sales', requireAdmin, wrap(async (req, res) => {
  await db().query(`GRANT DELETE ON ${dbId()}.Sales TO ${acct()}`);
  res.json({ message: 'DELETE granted on Sales only' });
}));

/
app.use((req, res) => res.status(404).json({ error: 'Route not found' }));
app.use((err, req, res, next) => {
  const map = { ER_DUP_ENTRY: 409, ER_ROW_IS_REFERENCED_2: 409, ER_NO_REFERENCED_ROW_2: 400,
                ER_BAD_FIELD_ERROR: 400, ER_BAD_NULL_ERROR: 400, ER_TRUNCATED_WRONG_VALUE: 400 };
  const status = map[err.code] || 500;
  if (status === 500) console.error(err);
  const msg = err.code === 'ER_ROW_IS_REFERENCED_2' ? 'Row is referenced by other records'
            : status === 500 ? 'Internal server error' : err.sqlMessage || err.message;
  res.status(status).json({ error: msg });
});

initDatabase()
  .then(() => app.listen(process.env.PORT || 3000, () => console.log(`API running on port ${process.env.PORT || 3000}`)))
  .catch((e) => { console.error('DB init failed:', e.message); process.exit(1); });
