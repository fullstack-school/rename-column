import { pool } from './db.js';

export async function createUser(email, display_name) {
  const { rows } = await pool.query(
    'INSERT INTO users (email, display_name) VALUES ($1, $2) RETURNING id, email, display_name',
    [email, display_name]
  );
  return rows[0];
}

export async function getUser(id) {
  const { rows } = await pool.query('SELECT id, email, display_name FROM users WHERE id = $1', [id]);
  return rows[0] ?? null;
}

export async function renameUser(id, display_name) {
  const { rows } = await pool.query(
    'UPDATE users SET display_name = $2 WHERE id = $1 RETURNING id, email, display_name',
    [id, display_name]
  );
  return rows[0] ?? null;
}
