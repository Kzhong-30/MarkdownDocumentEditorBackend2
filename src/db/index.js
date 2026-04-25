const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const config = require('../config');

const SALT_ROUNDS = 10;

class DatabaseService {
  constructor() {
    this.dbPath = config.dbPath;
    this.db = null;
    this.SQL = null;
  }

  async initialize() {
    try {
      this.SQL = await initSqlJs();
      
      if (fs.existsSync(this.dbPath)) {
        const fileBuffer = fs.readFileSync(this.dbPath);
        this.db = new this.SQL.Database(fileBuffer);
        console.log(`数据库已从文件加载: ${this.dbPath}`);
      } else {
        this.db = new this.SQL.Database();
        console.log(`创建新数据库: ${this.dbPath}`);
      }
      
      this.createTables();
      this.saveToFile();
      
      await this.initializeDefaultUsers();
      
      console.log('数据库初始化完成');
    } catch (error) {
      console.error('数据库初始化失败:', error);
      throw error;
    }
  }

  createTables() {
    const tables = [
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        permission TEXT NOT NULL DEFAULT 'read',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT 'Untitled',
        content TEXT NOT NULL DEFAULT '',
        version INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS operations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        username TEXT NOT NULL,
        operation TEXT NOT NULL,
        version INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(document_id, version)
      )`,
      `CREATE TABLE IF NOT EXISTS comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        username TEXT NOT NULL,
        content TEXT NOT NULL,
        position INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    ];

    for (const sql of tables) {
      this.db.run(sql);
    }

    try {
      this.db.run('CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)');
      this.db.run('CREATE INDEX IF NOT EXISTS idx_operations_document_id ON operations(document_id)');
      this.db.run('CREATE INDEX IF NOT EXISTS idx_operations_version ON operations(version)');
      this.db.run('CREATE INDEX IF NOT EXISTS idx_snapshots_document_id ON snapshots(document_id)');
      this.db.run('CREATE INDEX IF NOT EXISTS idx_comments_document_id ON comments(document_id)');
    } catch (e) {
    }
  }

  async initializeDefaultUsers() {
    const defaultUsers = [
      {
        id: 'admin',
        username: 'admin',
        password: 'admin123',
        permission: 'write'
      },
      {
        id: 'user1',
        username: 'user1',
        password: 'user123',
        permission: 'comment'
      },
      {
        id: 'guest',
        username: 'guest',
        password: 'guest123',
        permission: 'read'
      }
    ];

    for (const user of defaultUsers) {
      const existingUser = this.getUserByUsername(user.username);
      if (!existingUser) {
        const passwordHash = await bcrypt.hash(user.password, SALT_ROUNDS);
        const now = this.getCurrentTimestamp();
        
        const stmt = this.prepare(`
          INSERT INTO users (id, username, password_hash, permission, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        
        stmt.run(user.id, user.username, passwordHash, user.permission, now, now);
        console.log(`✓ 默认用户已创建: ${user.username} (密码: ${user.password}, 权限: ${user.permission})`);
      }
    }
  }

  async createUser(id, username, password, permission = 'read') {
    const existingUser = this.getUserByUsername(username);
    if (existingUser) {
      throw new Error('用户名已存在');
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const now = this.getCurrentTimestamp();
    
    const stmt = this.prepare(`
      INSERT INTO users (id, username, password_hash, permission, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    
    stmt.run(id, username, passwordHash, permission, now, now);
    
    return this.getUserById(id);
  }

  getUserById(id) {
    const stmt = this.prepare('SELECT * FROM users WHERE id = ?');
    return stmt.get(id);
  }

  getUserByUsername(username) {
    const stmt = this.prepare('SELECT * FROM users WHERE username = ?');
    return stmt.get(username);
  }

  async verifyPassword(username, password) {
    const user = this.getUserByUsername(username);
    if (!user) {
      return { valid: false, error: '用户不存在' };
    }

    const isValid = await bcrypt.compare(password, user.password_hash);
    if (!isValid) {
      return { valid: false, error: '密码错误' };
    }

    return { 
      valid: true, 
      user: {
        id: user.id,
        username: user.username,
        permission: user.permission
      }
    };
  }

  async updateUserPassword(userId, newPassword) {
    const user = this.getUserById(userId);
    if (!user) {
      throw new Error('用户不存在');
    }

    const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    const now = this.getCurrentTimestamp();
    
    const stmt = this.prepare(`
      UPDATE users 
      SET password_hash = ?, updated_at = ?
      WHERE id = ?
    `);
    
    stmt.run(passwordHash, now, userId);
    return true;
  }

  updateUserPermission(userId, permission) {
    const validPermissions = ['read', 'comment', 'write'];
    if (!validPermissions.includes(permission)) {
      throw new Error('无效的权限级别');
    }

    const now = this.getCurrentTimestamp();
    const stmt = this.prepare(`
      UPDATE users 
      SET permission = ?, updated_at = ?
      WHERE id = ?
    `);
    
    const result = stmt.run(permission, now, userId);
    return result.changes > 0;
  }

  listUsers() {
    const stmt = this.prepare(`
      SELECT id, username, permission, created_at, updated_at 
      FROM users 
      ORDER BY created_at ASC
    `);
    return stmt.all();
  }

  saveToFile() {
    const data = this.db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(this.dbPath, buffer);
  }

  getCurrentTimestamp() {
    return new Date().toISOString();
  }

  prepare(sql) {
    return {
      run: (...params) => {
        this.db.run(sql, params);
        const lastId = this.db.exec('SELECT last_insert_rowid() as id')[0]?.values[0]?.[0];
        const changes = this.db.getRowsModified();
        this.saveToFile();
        return { lastInsertRowid: lastId, changes };
      },
      get: (...params) => {
        const result = this.db.exec(sql, params);
        if (result.length === 0 || result[0].values.length === 0) {
          return undefined;
        }
        const columns = result[0].columns;
        const values = result[0].values[0];
        const row = {};
        columns.forEach((col, i) => {
          row[col] = values[i];
        });
        return row;
      },
      all: (...params) => {
        const result = this.db.exec(sql, params);
        if (result.length === 0) {
          return [];
        }
        const columns = result[0].columns;
        return result[0].values.map(values => {
          const row = {};
          columns.forEach((col, i) => {
            row[col] = values[i];
          });
          return row;
        });
      }
    };
  }

  createDocument(id, title = 'Untitled', initialContent = '') {
    const now = this.getCurrentTimestamp();
    const stmt = this.prepare(`
      INSERT INTO documents (id, title, content, version, created_at, updated_at)
      VALUES (?, ?, ?, 0, ?, ?)
    `);
    
    stmt.run(id, title, initialContent, now, now);
    
    this.createSnapshot(id, 0, initialContent);
    
    return this.getDocument(id);
  }

  getDocument(id) {
    const stmt = this.prepare('SELECT * FROM documents WHERE id = ?');
    return stmt.get(id);
  }

  updateDocumentContent(id, content, version) {
    const now = this.getCurrentTimestamp();
    const stmt = this.prepare(`
      UPDATE documents 
      SET content = ?, version = ?, updated_at = ?
      WHERE id = ?
    `);
    
    const result = stmt.run(content, version, now, id);
    return result.changes > 0;
  }

  incrementDocumentVersion(id) {
    const now = this.getCurrentTimestamp();
    const stmt = this.prepare(`
      UPDATE documents 
      SET version = version + 1, updated_at = ?
      WHERE id = ?
    `);
    
    stmt.run(now, id);
    return this.getDocument(id).version;
  }

  listDocuments() {
    const stmt = this.prepare('SELECT * FROM documents ORDER BY updated_at DESC');
    return stmt.all();
  }

  saveOperation(documentId, userId, username, operation, version) {
    const now = this.getCurrentTimestamp();
    const stmt = this.prepare(`
      INSERT INTO operations (document_id, user_id, username, operation, version, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    
    const operationJson = typeof operation === 'string' ? operation : JSON.stringify(operation);
    const result = stmt.run(documentId, userId, username, operationJson, version, now);
    return result.lastInsertRowid;
  }

  getOperations(documentId, sinceVersion = 0) {
    const stmt = this.prepare(`
      SELECT * FROM operations 
      WHERE document_id = ? AND version > ?
      ORDER BY version ASC, created_at ASC
    `);
    
    const operations = stmt.all(documentId, sinceVersion);
    return operations.map(op => ({
      ...op,
      operation: JSON.parse(op.operation)
    }));
  }

  createSnapshot(documentId, version, content) {
    const now = this.getCurrentTimestamp();
    
    try {
      const stmt = this.prepare(`
        INSERT INTO snapshots (document_id, version, content, created_at)
        VALUES (?, ?, ?, ?)
      `);
      const result = stmt.run(documentId, version, content, now);
      return result.lastInsertRowid;
    } catch (e) {
      const updateStmt = this.prepare(`
        UPDATE snapshots 
        SET content = ?, created_at = ?
        WHERE document_id = ? AND version = ?
      `);
      updateStmt.run(content, now, documentId, version);
      
      const selectStmt = this.prepare('SELECT id FROM snapshots WHERE document_id = ? AND version = ?');
      const row = selectStmt.get(documentId, version);
      return row?.id;
    }
  }

  getSnapshot(documentId, version) {
    const stmt = this.prepare(`
      SELECT * FROM snapshots 
      WHERE document_id = ? AND version = ?
    `);
    
    return stmt.get(documentId, version);
  }

  getLatestSnapshot(documentId) {
    const stmt = this.prepare(`
      SELECT * FROM snapshots 
      WHERE document_id = ?
      ORDER BY version DESC
      LIMIT 1
    `);
    
    return stmt.get(documentId);
  }

  listSnapshots(documentId) {
    const stmt = this.prepare(`
      SELECT * FROM snapshots 
      WHERE document_id = ?
      ORDER BY version DESC
    `);
    
    return stmt.all(documentId);
  }

  saveComment(documentId, userId, username, content, position = null) {
    const now = this.getCurrentTimestamp();
    const stmt = this.prepare(`
      INSERT INTO comments (document_id, user_id, username, content, position, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    
    const result = stmt.run(documentId, userId, username, content, position, now);
    return result.lastInsertRowid;
  }

  getComments(documentId) {
    const stmt = this.prepare(`
      SELECT * FROM comments 
      WHERE document_id = ?
      ORDER BY created_at ASC
    `);
    
    return stmt.all(documentId);
  }

  close() {
    if (this.db) {
      this.saveToFile();
      this.db.close();
      console.log('数据库连接已关闭');
    }
  }
}

const dbService = new DatabaseService();
module.exports = dbService;
