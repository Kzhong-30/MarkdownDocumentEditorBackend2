const express = require('express');
const http = require('http');
const cors = require('cors');
const config = require('./config');
const WebSocketService = require('./websocket');
const db = require('./db');

const authRoutes = require('./routes/auth');
const docsRoutes = require('./routes/docs');

async function startServer() {
  try {
    console.log('正在初始化数据库...');
    await db.initialize();
    
    const app = express();
    const server = http.createServer(app);

    app.use(cors({
      origin: config.corsOrigin,
      credentials: true
    }));

    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));

    app.use((req, res, next) => {
      console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
      next();
    });

    app.use('/api/auth', authRoutes);
    app.use('/api/docs', docsRoutes);

    app.get('/api/health', (req, res) => {
      res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        version: '1.0.0'
      });
    });

    app.get('/', (req, res) => {
      res.json({
        name: 'Collaborative Markdown Editor Backend',
        version: '1.0.0',
        description: '实时协同 Markdown 文档编辑器后端服务',
        endpoints: {
          auth: '/api/auth',
          docs: '/api/docs',
          health: '/api/health',
          websocket: 'ws://host:port/{documentId}?token={jwt_token}'
        },
        features: [
          'Operational Transformation (OT) 并发冲突处理',
          '文档版本历史快照',
          'JWT 权限控制（读/写/评论三级权限）',
          'WebSocket 实时通信',
          'SQLite 数据存储'
        ]
      });
    });

    app.use((err, req, res, next) => {
      console.error('错误:', err);
      res.status(err.status || 500).json({
        error: err.message || '服务器内部错误'
      });
    });

    const wss = new WebSocketService(server);

    server.listen(config.port, () => {
      console.log(`
╔════════════════════════════════════════════════════════════╗
║   实时协同 Markdown 文档编辑器后端服务已启动                ║
╠════════════════════════════════════════════════════════════╣
║   HTTP 服务器:  http://localhost:${config.port}                            ║
║   WebSocket:    ws://localhost:${config.port}/{documentId}?token={token}  ║
╠════════════════════════════════════════════════════════════╣
║   API 端点:                                                  ║
║     GET    /                    - 服务信息                   ║
║     GET    /api/health          - 健康检查                   ║
║     POST   /api/auth/login      - 用户登录                   ║
║     POST   /api/auth/guest      - 访客登录                   ║
║     GET    /api/auth/verify     - 验证 Token                 ║
║     GET    /api/docs            - 获取文档列表               ║
║     POST   /api/docs            - 创建文档                   ║
║     GET    /api/docs/:id        - 获取文档详情               ║
║     GET    /api/docs/:id/snapshots - 获取版本快照           ║
║     POST   /api/docs/:id/restore/:version - 恢复版本        ║
╚════════════════════════════════════════════════════════════╝
      `);
    });

    process.on('SIGINT', () => {
      console.log('\n正在关闭服务器...');
      server.close(() => {
        db.close();
        console.log('服务器已关闭');
        process.exit(0);
      });
    });

    return { app, server, wss };

  } catch (error) {
    console.error('服务器启动失败:', error);
    process.exit(1);
  }
}

startServer();
