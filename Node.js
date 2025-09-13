const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'peerup-secret-key-change-in-production';
const SALT_ROUNDS = 12;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Initialize SQLite database
const dbPath = path.join(__dirname, 'peerup.db');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Error opening database:', err.message);
  } else {
    console.log('Connected to SQLite database');
    initializeDatabase();
  }
});

// Database initialization
function initializeDatabase() {
  db.serialize(() => {
    // Users table
    db.run(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      total_study_minutes INTEGER DEFAULT 0,
      study_streak INTEGER DEFAULT 0,
      last_study_date DATE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Study sessions table
    db.run(`CREATE TABLE IF NOT EXISTS study_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL,
      subject TEXT,
      notes TEXT,
      session_date DATE DEFAULT (DATE('now')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )`);

    // Courses table
    db.run(`CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_code TEXT UNIQUE NOT NULL,
      course_name TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // User courses (many-to-many relationship)
    db.run(`CREATE TABLE IF NOT EXISTS user_courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      course_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
      FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE,
      UNIQUE(user_id, course_id)
    )`);

    // Study partnerships table
    db.run(`CREATE TABLE IF NOT EXISTS study_partnerships (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requester_id INTEGER NOT NULL,
      partner_id INTEGER NOT NULL,
      course_id INTEGER NOT NULL,
      purpose TEXT NOT NULL,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'rejected', 'completed')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (requester_id) REFERENCES users (id) ON DELETE CASCADE,
      FOREIGN KEY (partner_id) REFERENCES users (id) ON DELETE CASCADE,
      FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
    )`);

    // Study partner requests table
    db.run(`CREATE TABLE IF NOT EXISTS partner_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      purpose TEXT NOT NULL,
      course_codes TEXT NOT NULL,
      status TEXT DEFAULT 'active' CHECK(status IN ('active', 'fulfilled', 'expired')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME DEFAULT (DATETIME('now', '+7 days')),
      FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )`);

    // Create indexes for better performance
    db.run(`CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_study_sessions_user_id ON study_sessions(user_id)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_study_sessions_date ON study_sessions(session_date)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_user_courses_user_id ON user_courses(user_id)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_partnerships_status ON study_partnerships(status)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_partner_requests_status ON partner_requests(status)`);

    console.log('Database tables initialized successfully');
    insertSampleData();
  });
}

// Insert sample data for testing
function insertSampleData() {
  // Sample courses
  const sampleCourses = [
    ['CS101', 'Introduction to Computer Science'],
    ['CS122', 'Principles of Imperative Computation'],
    ['MATH151', 'Concepts of Mathematics'],
    ['PHYS150', 'General Physics I'],
    ['CHEM101', 'General Chemistry'],
    ['ENG101', 'English Composition']
  ];

  const insertCourse = db.prepare(`INSERT OR IGNORE INTO courses (course_code, course_name) VALUES (?, ?)`);
  sampleCourses.forEach(([code, name]) => {
    insertCourse.run(code, name);
  });
  insertCourse.finalize();

  // Sample user (for testing)
  bcrypt.hash('demo123', SALT_ROUNDS, (err, hash) => {
    if (!err) {
      db.run(`INSERT OR IGNORE INTO users (name, email, password_hash, total_study_minutes, study_streak) 
              VALUES (?, ?, ?, ?, ?)`, 
              ['Demo User', 'demo@peerup.com', hash, 240, 5]);
    }
  });
}

// JWT Authentication middleware
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
}

// AUTHENTICATION ROUTES

// User registration
app.post('/api/auth/register', async (req, res) => {
  const { name, email, password } = req.body;

  // Validation
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email, and password are required' });
  }

  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long' });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({ error: 'Please provide a valid email address' });
  }

  try {
    // Check if user already exists
    db.get('SELECT id FROM users WHERE email = ?', [email.toLowerCase()], async (err, row) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      if (row) {
        return res.status(409).json({ error: 'User with this email already exists' });
      }

      // Hash password and create user
      try {
        const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
        
        db.run('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
               [name, email.toLowerCase(), passwordHash],
               function(err) {
                 if (err) {
                   console.error('Error creating user:', err);
                   return res.status(500).json({ error: 'Failed to create user' });
                 }

                 const token = jwt.sign(
                   { userId: this.lastID, email: email.toLowerCase() },
                   JWT_SECRET,
                   { expiresIn: '7d' }
                 );

                 res.status(201).json({
                   message: 'User created successfully',
                   token,
                   user: {
                     id: this.lastID,
                     name,
                     email: email.toLowerCase()
                   }
                 });
               });
      } catch (hashError) {
        console.error('Password hashing error:', hashError);
        return res.status(500).json({ error: 'Internal server error' });
      }
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// User login
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  db.get('SELECT * FROM users WHERE email = ?', [email.toLowerCase()], async (err, user) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }

    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    try {
      const validPassword = await bcrypt.compare(password, user.password_hash);
      if (!validPassword) {
        return res.status(401).json({ error: 'Invalid email or password' });
      }

      const token = jwt.sign(
        { userId: user.id, email: user.email },
        JWT_SECRET,
        { expiresIn: '7d' }
      );

      res.json({
        message: 'Login successful',
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          totalStudyMinutes: user.total_study_minutes,
          studyStreak: user.study_streak
        }
      });
    } catch (error) {
      console.error('Login error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
});

// STUDY SESSION ROUTES

// Create study session
app.post('/api/sessions', authenticateToken, (req, res) => {
  const { durationMinutes, subject, notes } = req.body;
  const userId = req.user.userId;

  if (!durationMinutes || durationMinutes <= 0) {
    return res.status(400).json({ error: 'Valid duration in minutes is required' });
  }

  // Start transaction
  db.serialize(() => {
    db.run('BEGIN TRANSACTION');

    // Insert study session
    db.run('INSERT INTO study_sessions (user_id, duration_minutes, subject, notes) VALUES (?, ?, ?, ?)',
           [userId, durationMinutes, subject || null, notes || null],
           function(err) {
             if (err) {
               db.run('ROLLBACK');
               console.error('Error creating study session:', err);
               return res.status(500).json({ error: 'Failed to create study session' });
             }

             const sessionId = this.lastID;

             // Update user's total study time and streak
             const today = new Date().toISOString().split('T')[0];
             
             db.get('SELECT total_study_minutes, study_streak, last_study_date FROM users WHERE id = ?',
                    [userId], (err, user) => {
                      if (err) {
                        db.run('ROLLBACK');
                        return res.status(500).json({ error: 'Failed to update user stats' });
                      }

                      let newStreak = user.study_streak;
                      const lastStudyDate = user.last_study_date;
                      
                      // Calculate streak
                      if (!lastStudyDate) {
                        newStreak = 1;
                      } else {
                        const yesterday = new Date();
                        yesterday.setDate(yesterday.getDate() - 1);
                        const yesterdayStr = yesterday.toISOString().split('T')[0];
                        
                        if (lastStudyDate === yesterdayStr) {
                          newStreak += 1;
                        } else if (lastStudyDate !== today) {
                          newStreak = 1;
                        }
                        // If lastStudyDate === today, keep current streak
                      }

                      // Update user stats
                      db.run(`UPDATE users SET 
                              total_study_minutes = total_study_minutes + ?,
                              study_streak = ?,
                              last_study_date = ?,
                              updated_at = CURRENT_TIMESTAMP
                              WHERE id = ?`,
                             [durationMinutes, newStreak, today, userId], (err) => {
                               if (err) {
                                 db.run('ROLLBACK');
                                 return res.status(500).json({ error: 'Failed to update user stats' });
                               }

                               db.run('COMMIT');
                               res.status(201).json({
                                 message: 'Study session created successfully',
                                 sessionId,
                                 newTotalMinutes: user.total_study_minutes + durationMinutes,
                                 newStreak
                               });
                             });
                    });
           });
  });
});

// Get user's study sessions
app.get('/api/sessions', authenticateToken, (req, res) => {
  const userId = req.user.userId;
  const { limit = 50, offset = 0 } = req.query;

  db.all(`SELECT id, duration_minutes, subject, notes, session_date, created_at 
          FROM study_sessions 
          WHERE user_id = ? 
          ORDER BY created_at DESC 
          LIMIT ? OFFSET ?`,
         [userId, parseInt(limit), parseInt(offset)], (err, sessions) => {
           if (err) {
             console.error('Error fetching sessions:', err);
             return res.status(500).json({ error: 'Failed to fetch study sessions' });
           }

           res.json({
             sessions,
             total: sessions.length
           });
         });
});

// LEADERBOARD ROUTES

// Get leaderboard
app.get('/api/leaderboard', (req, res) => {
  const { period = 'all', limit = 10 } = req.query;
  
  let query;
  let params = [];

  switch (period) {
    case 'daily':
      query = `SELECT u.name, u.email, COALESCE(SUM(s.duration_minutes), 0) as total_minutes
               FROM users u
               LEFT JOIN study_sessions s ON u.id = s.user_id AND s.session_date = DATE('now')
               GROUP BY u.id, u.name, u.email
               ORDER BY total_minutes DESC
               LIMIT ?`;
      params = [parseInt(limit)];
      break;
    case 'weekly':
      query = `SELECT u.name, u.email, COALESCE(SUM(s.duration_minutes), 0) as total_minutes
               FROM users u
               LEFT JOIN study_sessions s ON u.id = s.user_id 
               AND s.session_date >= DATE('now', '-7 days')
               GROUP BY u.id, u.name, u.email
               ORDER BY total_minutes DESC
               LIMIT ?`;
      params = [parseInt(limit)];
      break;
    case 'monthly':
      query = `SELECT u.name, u.email, COALESCE(SUM(s.duration_minutes), 0) as total_minutes
               FROM users u
               LEFT JOIN study_sessions s ON u.id = s.user_id 
               AND s.session_date >= DATE('now', '-30 days')
               GROUP BY u.id, u.name, u.email
               ORDER BY total_minutes DESC
               LIMIT ?`;
      params = [parseInt(limit)];
      break;
    default: // 'all'
      query = `SELECT name, email, total_study_minutes as total_minutes, study_streak
               FROM users 
               ORDER BY total_study_minutes DESC 
               LIMIT ?`;
      params = [parseInt(limit)];
  }

  db.all(query, params, (err, results) => {
    if (err) {
      console.error('Error fetching leaderboard:', err);
      return res.status(500).json({ error: 'Failed to fetch leaderboard' });
    }

    const leaderboard = results.map((user, index) => ({
      rank: index + 1,
      name: user.name,
      email: user.email.replace(/(.{2}).*@/, '$1***@'), // Partially hide email
      totalMinutes: user.total_minutes,
      hours: Math.floor(user.total_minutes / 60),
      streak: user.study_streak || 0
    }));

    res.json({
      leaderboard,
      period,
      total: results.length
    });
  });
});

// STUDY PARTNER ROUTES

// Create partner request
app.post('/api/partner-requests', authenticateToken, (req, res) => {
  const { purpose, courseCodes } = req.body;
  const userId = req.user.userId;

  if (!purpose || !courseCodes) {
    return res.status(400).json({ error: 'Purpose and course codes are required' });
  }

  // Parse and validate course codes
  const courses = courseCodes.split(',').map(code => code.trim().toUpperCase()).filter(code => code);
  
  if (courses.length === 0) {
    return res.status(400).json({ error: 'At least one valid course code is required' });
  }

  // Deactivate any existing active requests for this user
  db.run('UPDATE partner_requests SET status = "expired" WHERE user_id = ? AND status = "active"',
         [userId], (err) => {
           if (err) {
             console.error('Error updating old requests:', err);
             return res.status(500).json({ error: 'Failed to create partner request' });
           }

           // Create new request
           db.run('INSERT INTO partner_requests (user_id, purpose, course_codes) VALUES (?, ?, ?)',
                  [userId, purpose, courses.join(', ')], function(err) {
                    if (err) {
                      console.error('Error creating partner request:', err);
                      return res.status(500).json({ error: 'Failed to create partner request' });
                    }

                    res.status(201).json({
                      message: 'Partner request created successfully',
                      requestId: this.lastID,
                      matches: findPotentialMatches(userId, courses, purpose)
                    });
                  });
         });
});

// Find potential study partners
function findPotentialMatches(userId, userCourses, userPurpose) {
  // This is a simplified matching algorithm
  // In a real application, this would be more sophisticated
  const matches = [];
  
  // For demo purposes, return mock matches
  const mockMatches = [
    { name: 'Alice Johnson', email: 'alice@andrew.cmu.edu', commonCourses: ['CS122'], purpose: 'homework' },
    { name: 'Bob Smith', email: 'bob@andrew.cmu.edu', commonCourses: ['MATH151'], purpose: 'exam prep' },
    { name: 'Carol Davis', email: 'carol@andrew.cmu.edu', commonCourses: ['CS122', 'MATH151'], purpose: 'study group' }
  ];

  return mockMatches.slice(0, 3); // Return up to 3 matches
}

// Get partner requests for user
app.get('/api/partner-requests', authenticateToken, (req, res) => {
  const userId = req.user.userId;

  db.all(`SELECT pr.*, u.name, u.email 
          FROM partner_requests pr
          JOIN users u ON pr.user_id = u.id
          WHERE pr.user_id = ? OR pr.id IN (
            SELECT DISTINCT pr2.id FROM partner_requests pr2
            WHERE pr2.status = 'active' 
            AND pr2.user_id != ?
            AND pr2.expires_at > DATETIME('now')
          )
          ORDER BY pr.created_at DESC`,
         [userId, userId], (err, requests) => {
           if (err) {
             console.error('Error fetching partner requests:', err);
             return res.status(500).json({ error: 'Failed to fetch partner requests' });
           }

           res.json({
             requests: requests.map(req => ({
               id: req.id,
               userId: req.user_id,
               name: req.name,
               email: req.email,
               purpose: req.purpose,
               courseCodes: req.course_codes,
               status: req.status,
               createdAt: req.created_at,
               expiresAt: req.expires_at,
               isOwnRequest: req.user_id === userId
             }))
           });
         });
});

// USER PROFILE ROUTES

// Get user profile
app.get('/api/user/profile', authenticateToken, (req, res) => {
  const userId = req.user.userId;

  db.get(`SELECT u.*, 
          (SELECT COUNT(*) FROM study_sessions WHERE user_id = u.id) as total_sessions,
          (SELECT COUNT(*) FROM study_sessions WHERE user_id = u.id AND session_date = DATE('now')) as sessions_today
          FROM users u 
          WHERE u.id = ?`, [userId], (err, user) => {
    if (err) {
      console.error('Error fetching user profile:', err);
      return res.status(500).json({ error: 'Failed to fetch user profile' });
    }

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      totalStudyMinutes: user.total_study_minutes,
      studyStreak: user.study_streak,
      totalSessions: user.total_sessions,
      sessionsToday: user.sessions_today,
      lastStudyDate: user.last_study_date,
      memberSince: user.created_at
    });
  });
});

// COURSES ROUTES

// Get all courses
app.get('/api/courses', (req, res) => {
  db.all('SELECT * FROM courses ORDER BY course_code', (err, courses) => {
    if (err) {
      console.error('Error fetching courses:', err);
      return res.status(500).json({ error: 'Failed to fetch courses' });
    }

    res.json({ courses });
  });
});

// Add course
app.post('/api/courses', authenticateToken, (req, res) => {
  const { courseCode, courseName } = req.body;

  if (!courseCode) {
    return res.status(400).json({ error: 'Course code is required' });
  }

  db.run('INSERT OR IGNORE INTO courses (course_code, course_name) VALUES (?, ?)',
         [courseCode.toUpperCase(), courseName || null], function(err) {
           if (err) {
             console.error('Error adding course:', err);
             return res.status(500).json({ error: 'Failed to add course' });
           }

           if (this.changes === 0) {
             return res.status(409).json({ error: 'Course already exists' });
           }

           res.status(201).json({
             message: 'Course added successfully',
             courseId: this.lastID
           });
         });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('Shutting down server...');
  db.close((err) => {
    if (err) {
      console.error('Error closing database:', err.message);
    } else {
      console.log('Database connection closed.');
    }
    process.exit(0);
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`PeerUp server running on port ${PORT}`);
  console.log(`API endpoints available at http://localhost:${PORT}/api/`);
});