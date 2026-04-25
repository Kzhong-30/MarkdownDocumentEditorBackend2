module.exports = {
  port: process.env.PORT || 3000,
  jwtSecret: process.env.JWT_SECRET || 'your-super-secret-jwt-key-change-in-production',
  jwtExpiresIn: '24h',
  dbPath: process.env.DB_PATH || './collaborative-editor.db',
  corsOrigin: process.env.CORS_ORIGIN || '*'
};
