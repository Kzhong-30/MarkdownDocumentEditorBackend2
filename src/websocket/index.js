const WebSocket = require('ws');
const { Operation, OperationalTransformation } = require('../ot');
const { AuthService, PermissionLevels } = require('../auth');
const db = require('../db');

class DocumentSession {
  constructor(documentId) {
    this.documentId = documentId;
    this.clients = new Map();
    this.document = null;
    this.loadDocument();
  }

  loadDocument() {
    this.document = db.getDocument(this.documentId);
    if (!this.document) {
      this.document = db.createDocument(this.documentId, 'Untitled Document', '');
    }
    console.log(`文档会话已加载: ${this.documentId}`);
  }

  addClient(ws, user) {
    const clientId = `${user.userId}-${Date.now()}`;
    this.clients.set(clientId, { ws, user, documentVersion: this.document.version });
    
    console.log(`客户端加入文档 ${this.documentId}: ${user.username}`);
    
    this.sendToClient(ws, {
      type: 'document_state',
      documentId: this.documentId,
      content: this.document.content,
      version: this.document.version,
      users: this.getActiveUsers()
    });

    this.broadcast({
      type: 'user_join',
      user: {
        userId: user.userId,
        username: user.username,
        permission: user.permission
      },
      users: this.getActiveUsers()
    }, ws);

    return clientId;
  }

  removeClient(clientId) {
    const client = this.clients.get(clientId);
    if (client) {
      this.clients.delete(clientId);
      console.log(`客户端离开文档 ${this.documentId}: ${client.user.username}`);
      
      this.broadcast({
        type: 'user_leave',
        user: {
          userId: client.user.userId,
          username: client.user.username
        },
        users: this.getActiveUsers()
      });
    }
  }

  getActiveUsers() {
    const users = [];
    for (const [, client] of this.clients) {
      users.push({
        userId: client.user.userId,
        username: client.user.username,
        permission: client.user.permission
      });
    }
    return users;
  }

  handleOperation(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client) return;

    const user = client.user;
    
    if (!AuthService.canWrite(user.permission)) {
      this.sendToClient(client.ws, {
        type: 'error',
        message: '没有编辑权限'
      });
      return;
    }

    const { operation: opData, clientVersion } = data;
    
    if (opData.type === 'batch') {
      this.handleBatchOperations(clientId, opData.operations, clientVersion);
      return;
    }

    const clientOp = Operation.fromJSON(opData);
    
    let currentVersion = this.document.version;
    let transformedOp = clientOp;
    
    if (clientVersion < currentVersion) {
      const serverOpsData = db.getOperations(this.documentId, clientVersion);
      const serverOps = serverOpsData.map(o => Operation.fromJSON(o.operation));
      
      for (const serverOp of serverOps) {
        transformedOp = OperationalTransformation.transform(serverOp, transformedOp);
      }
    }

    let newContent;
    try {
      newContent = transformedOp.apply(this.document.content);
    } catch (error) {
      this.sendToClient(client.ws, {
        type: 'error',
        message: '操作应用失败: ' + error.message
      });
      return;
    }

    const newVersion = currentVersion + 1;
    db.updateDocumentContent(this.documentId, newContent, newVersion);
    db.saveOperation(this.documentId, user.userId, user.username, transformedOp.toJSON(), newVersion);

    if (newVersion % 10 === 0) {
      db.createSnapshot(this.documentId, newVersion, newContent);
    }

    this.document.content = newContent;
    this.document.version = newVersion;

    this.broadcast({
      type: 'operation',
      documentId: this.documentId,
      operation: transformedOp.toJSON(),
      version: newVersion,
      user: {
        userId: user.userId,
        username: user.username
      }
    });

    this.sendToClient(client.ws, {
      type: 'ack',
      clientVersion: clientVersion,
      serverVersion: newVersion
    });

    console.log(`文档 ${this.documentId} 版本更新至 ${newVersion}，操作: ${JSON.stringify(transformedOp.toJSON())}`);
  }

  handleBatchOperations(clientId, operations, clientVersion) {
    const client = this.clients.get(clientId);
    if (!client) return;

    const user = client.user;
    let currentVersion = this.document.version;
    let newContent = this.document.content;
    const transformedOps = [];

    const ops = operations.map(o => Operation.fromJSON(o));
    const serverOpsData = db.getOperations(this.documentId, clientVersion);
    const serverOps = serverOpsData.map(o => Operation.fromJSON(o.operation));

    for (let clientOp of ops) {
      let transformedOp = clientOp;
      
      for (const serverOp of serverOps) {
        transformedOp = OperationalTransformation.transform(serverOp, transformedOp);
      }

      for (const alreadyTransformed of transformedOps) {
        transformedOp = OperationalTransformation.transform(alreadyTransformed, transformedOp);
      }

      try {
        newContent = transformedOp.apply(newContent);
        transformedOps.push(transformedOp);
      } catch (error) {
        console.error('批量操作应用失败:', error);
        continue;
      }
    }

    const newVersion = currentVersion + 1;
    db.updateDocumentContent(this.documentId, newContent, newVersion);
    
    for (const op of transformedOps) {
      db.saveOperation(this.documentId, user.userId, user.username, op.toJSON(), newVersion);
    }

    if (newVersion % 10 === 0) {
      db.createSnapshot(this.documentId, newVersion, newContent);
    }

    this.document.content = newContent;
    this.document.version = newVersion;

    this.broadcast({
      type: 'batch_operation',
      documentId: this.documentId,
      operations: transformedOps.map(op => op.toJSON()),
      version: newVersion,
      user: {
        userId: user.userId,
        username: user.username
      }
    });

    this.sendToClient(client.ws, {
      type: 'ack',
      clientVersion: clientVersion,
      serverVersion: newVersion
    });

    console.log(`文档 ${this.documentId} 批量操作后版本更新至 ${newVersion}`);
  }

  handleComment(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client) return;

    const user = client.user;
    
    if (!AuthService.canComment(user.permission)) {
      this.sendToClient(client.ws, {
        type: 'error',
        message: '没有评论权限'
      });
      return;
    }

    const { content, position } = data;
    
    const commentId = db.saveComment(
      this.documentId,
      user.userId,
      user.username,
      content,
      position
    );

    this.broadcast({
      type: 'comment',
      documentId: this.documentId,
      comment: {
        id: commentId,
        userId: user.userId,
        username: user.username,
        content,
        position,
        createdAt: new Date().toISOString()
      }
    });

    console.log(`文档 ${this.documentId} 新增评论: ${user.username}`);
  }

  handleCursor(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client) return;

    const user = client.user;
    const { position, selection } = data;

    this.broadcast({
      type: 'cursor',
      documentId: this.documentId,
      user: {
        userId: user.userId,
        username: user.username
      },
      position,
      selection
    }, client.ws);
  }

  sendToClient(ws, message) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  broadcast(message, excludeWs = null) {
    for (const [, client] of this.clients) {
      if (client.ws !== excludeWs && client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(JSON.stringify(message));
      }
    }
  }

  isEmpty() {
    return this.clients.size === 0;
  }
}

class WebSocketService {
  constructor(server) {
    this.wss = new WebSocket.Server({ server });
    this.sessions = new Map();
    this.clientToSession = new Map();

    this.wss.on('connection', (ws, req) => {
      this.handleConnection(ws, req);
    });

    console.log('WebSocket 服务已启动');
  }

  handleConnection(ws, req) {
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token');
    const documentId = url.pathname.slice(1);

    console.log(`新连接: documentId=${documentId}`);

    const authResult = AuthService.wsAuthMiddleware(token);
    if (!authResult.valid) {
      ws.close(1008, authResult.error);
      return;
    }

    if (!documentId) {
      ws.close(1008, '未指定文档ID');
      return;
    }

    let session = this.sessions.get(documentId);
    if (!session) {
      session = new DocumentSession(documentId);
      this.sessions.set(documentId, session);
    }

    const clientId = session.addClient(ws, authResult.user);
    this.clientToSession.set(clientId, { session, documentId });

    ws.on('message', (message) => {
      this.handleMessage(clientId, message);
    });

    ws.on('close', () => {
      this.handleClose(clientId);
    });

    ws.on('error', (error) => {
      console.error('WebSocket 错误:', error);
      this.handleClose(clientId);
    });
  }

  handleMessage(clientId, message) {
    const clientInfo = this.clientToSession.get(clientId);
    if (!clientInfo) return;

    const { session } = clientInfo;

    try {
      const data = JSON.parse(message.toString());
      
      switch (data.type) {
        case 'operation':
          session.handleOperation(clientId, data);
          break;
        case 'comment':
          session.handleComment(clientId, data);
          break;
        case 'cursor':
          session.handleCursor(clientId, data);
          break;
        default:
          console.log('未知消息类型:', data.type);
      }
    } catch (error) {
      console.error('消息解析失败:', error);
    }
  }

  handleClose(clientId) {
    const clientInfo = this.clientToSession.get(clientId);
    if (!clientInfo) return;

    const { session, documentId } = clientInfo;
    session.removeClient(clientId);
    this.clientToSession.delete(clientId);

    if (session.isEmpty()) {
      this.sessions.delete(documentId);
      console.log(`文档会话已清理: ${documentId}`);
    }
  }
}

module.exports = WebSocketService;
