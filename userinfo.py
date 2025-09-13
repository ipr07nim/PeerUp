import flask
from flask import Flask, request, jsonify
import sqlite3
import hashlib
import os

app = Flask(__name__)

# Database setup
def init_db():
    conn = sqlite3.connect('userinfo.db')
    c = conn.cursor()
    c.execute('''CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL
    )''')
    conn.commit()
    conn.close()

# Hash password
def hash_password(password):
    return hashlib.sha256(password.encode()).hexdigest()

# Initialize database
init_db()

@app.route('/signup', methods=['POST'])
def signup():
    data = request.get_json()
    name = data.get('name')
    email = data.get('email')
    password = data.get('password')
    confirm_password = data.get('confirmPassword')

    if not all([name, email, password, confirm_password]):
        return jsonify({'error': 'All fields are required'}), 400

    if password != confirm_password:
        return jsonify({'error': 'Passwords do not match'}), 400

    try:
        conn = sqlite3.connect('userinfo.db')
        c = conn.cursor()
        password_hash = hash_password(password)
        c.execute("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
                 (name, email, password_hash))
        conn.commit()
        conn.close()
        return jsonify({'message': 'User registered successfully'}), 201
    except sqlite3.IntegrityError:
        conn.close()
        return jsonify({'error': 'Email already exists'}), 400
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/login', methods=['POST'])
def login():
    data = request.get_json()
    email = data.get('email')
    password = data.get('password')

    if not all([email, password]):
        return jsonify({'error': 'Email and password are required'}), 400

    conn = sqlite3.connect('userinfo.db')
    c = conn.cursor()
    c.execute("SELECT name, password_hash FROM users WHERE email = ?", (email,))
    user = c.fetchone()
    conn.close()

    if user and user[1] == hash_password(password):
        return jsonify({'message': 'Login successful', 'name': user[0]}), 200
    else:
        return jsonify({'error': 'Invalid email or password'}), 401

if __name__ == '__main__':
    app.run(debug=True)