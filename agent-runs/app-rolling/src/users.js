import { pool } from './db.js';

export async function createUser(email, name) {
  const { rows } = await pool.query(
    'INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id, email, name',
    [email, name]
  );
  return rows[0];
}

export async function getUser(id) {
  const { rows } = await pool.query('SELECT id, email, name FROM users WHERE id = $1', [id]);
  return rows[0] ?? null;
}

export async function renameUser(id, name) {
  const { rows } = await pool.query(
    'UPDATE users SET name = $2 WHERE id = $1 RETURNING id, email, name',
    [id, name]
  );
  return rows[0] ?? null;
}
