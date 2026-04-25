const express = require('express');
const router = express.Router();
const { AuthService, PermissionLevels } = require('../auth');
const db = require('../db');
const { Operation, OperationalTransformation } = require('../ot');

router.get('/', AuthService.authMiddleware(PermissionLevels.READ), (req, res) => {
  const documents = db.listDocuments();
  res.json(documents);
});

router.post('/', AuthService.authMiddleware(PermissionLevels.WRITE), (req, res) => {
  const { id, title, content } = req.body;
  
  if (!id) {
    return res.status(400).json({
      error: '缺少必要参数: id 是必需的'
    });
  }

  const existingDoc = db.getDocument(id);
  if (existingDoc) {
    return res.status(409).json({
      error: '文档已存在'
    });
  }

  const document = db.createDocument(id, title || 'Untitled', content || '');
  res.status(201).json(document);
});

router.get('/:id', AuthService.authMiddleware(PermissionLevels.READ), (req, res) => {
  const { id } = req.params;
  const document = db.getDocument(id);

  if (!document) {
    return res.status(404).json({
      error: '文档不存在'
    });
  }

  res.json(document);
});

router.put('/:id', AuthService.authMiddleware(PermissionLevels.WRITE), (req, res) => {
  const { id } = req.params;
  const { title, content } = req.body;

  const document = db.getDocument(id);
  if (!document) {
    return res.status(404).json({
      error: '文档不存在'
    });
  }

  if (title) {
    db.db.prepare('UPDATE documents SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(title, id);
  }

  if (content !== undefined) {
    const newVersion = document.version + 1;
    db.updateDocumentContent(id, content, newVersion);
    db.createSnapshot(id, newVersion, content);
  }

  const updatedDoc = db.getDocument(id);
  res.json(updatedDoc);
});

router.get('/:id/snapshots', AuthService.authMiddleware(PermissionLevels.READ), (req, res) => {
  const { id } = req.params;
  
  const document = db.getDocument(id);
  if (!document) {
    return res.status(404).json({
      error: '文档不存在'
    });
  }

  const snapshots = db.listSnapshots(id);
  res.json(snapshots);
});

router.get('/:id/snapshots/:version', AuthService.authMiddleware(PermissionLevels.READ), (req, res) => {
  const { id, version } = req.params;
  
  const document = db.getDocument(id);
  if (!document) {
    return res.status(404).json({
      error: '文档不存在'
    });
  }

  const snapshot = db.getSnapshot(id, parseInt(version));
  if (!snapshot) {
    return res.status(404).json({
      error: '快照不存在'
    });
  }

  res.json(snapshot);
});

router.post('/:id/restore/:version', AuthService.authMiddleware(PermissionLevels.WRITE), (req, res) => {
  const { id, version } = req.params;
  
  const document = db.getDocument(id);
  if (!document) {
    return res.status(404).json({
      error: '文档不存在'
    });
  }

  const snapshot = db.getSnapshot(id, parseInt(version));
  if (!snapshot) {
    return res.status(404).json({
      error: '快照不存在'
    });
  }

  const newVersion = document.version + 1;
  db.updateDocumentContent(id, snapshot.content, newVersion);
  db.createSnapshot(id, newVersion, snapshot.content);

  const updatedDoc = db.getDocument(id);
  res.json({
    message: '文档已恢复到版本 ' + version,
    document: updatedDoc
  });
});

router.get('/:id/operations', AuthService.authMiddleware(PermissionLevels.READ), (req, res) => {
  const { id } = req.params;
  const { sinceVersion = 0 } = req.query;
  
  const document = db.getDocument(id);
  if (!document) {
    return res.status(404).json({
      error: '文档不存在'
    });
  }

  const operations = db.getOperations(id, parseInt(sinceVersion));
  res.json(operations);
});

router.get('/:id/comments', AuthService.authMiddleware(PermissionLevels.READ), (req, res) => {
  const { id } = req.params;
  
  const document = db.getDocument(id);
  if (!document) {
    return res.status(404).json({
      error: '文档不存在'
    });
  }

  const comments = db.getComments(id);
  res.json(comments);
});

router.post('/:id/comments', AuthService.authMiddleware(PermissionLevels.COMMENT), (req, res) => {
  const { id } = req.params;
  const { content, position } = req.body;
  
  const document = db.getDocument(id);
  if (!document) {
    return res.status(404).json({
      error: '文档不存在'
    });
  }

  if (!content) {
    return res.status(400).json({
      error: '缺少必要参数: content 是必需的'
    });
  }

  const commentId = db.saveComment(
    id,
    req.user.userId,
    req.user.username,
    content,
    position
  );

  res.status(201).json({
    id: commentId,
    documentId: id,
    userId: req.user.userId,
    username: req.user.username,
    content,
    position,
    createdAt: new Date().toISOString()
  });
});

module.exports = router;
