const express = require('express');
const router = express.Router();
const { AuthService, PermissionLevels } = require('../auth');
const db = require('../db');

router.post('/register', async (req, res) => {
  try {
    const { userId, username, password, permission } = req.body;

    if (!userId || !username || !password) {
      return res.status(400).json({
        error: '缺少必要参数: userId、username 和 password 是必需的'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        error: '密码长度至少为 6 个字符'
      });
    }

    const validPermissions = Object.values(PermissionLevels);
    const userPermission = validPermissions.includes(permission) ? permission : PermissionLevels.READ;

    const user = await db.createUser(userId, username, password, userPermission);

    const token = AuthService.generateToken(user.id, user.username, user.permission);

    res.status(201).json({
      message: '用户注册成功',
      token,
      user: {
        userId: user.id,
        username: user.username,
        permission: user.permission
      },
      expiresIn: '24h'
    });

  } catch (error) {
    if (error.message === '用户名已存在') {
      return res.status(409).json({
        error: '用户名已存在'
      });
    }
    console.error('注册失败:', error);
    res.status(500).json({
      error: '注册失败，请稍后重试'
    });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { username, password, userId, permission } = req.body;

    if (password) {
      if (!username) {
        return res.status(400).json({
          error: '缺少必要参数: username 是必需的'
        });
      }

      const result = await db.verifyPassword(username, password);

      if (!result.valid) {
        return res.status(401).json({
          error: result.error
        });
      }

      const token = AuthService.generateToken(
        result.user.id, 
        result.user.username, 
        result.user.permission
      );

      res.json({
        message: '登录成功',
        token,
        user: {
          userId: result.user.id,
          username: result.user.username,
          permission: result.user.permission
        },
        expiresIn: '24h'
      });

    } else {
      if (!userId || !username) {
        return res.status(400).json({
          error: '缺少必要参数: 请提供 username 和 password 进行登录，或提供 userId 和 username 进行无密码登录'
        });
      }

      const validPermissions = Object.values(PermissionLevels);
      const userPermission = validPermissions.includes(permission) ? permission : PermissionLevels.READ;

      const token = AuthService.generateToken(userId, username, userPermission);

      res.json({
        message: '无密码登录成功（用于测试）',
        token,
        user: {
          userId,
          username,
          permission: userPermission
        },
        expiresIn: '24h'
      });
    }

  } catch (error) {
    console.error('登录失败:', error);
    res.status(500).json({
      error: '登录失败，请稍后重试'
    });
  }
});

router.post('/guest', (req, res) => {
  const { username } = req.body;
  const userId = `guest_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  const guestName = username || `Guest_${userId.substr(-5)}`;

  const token = AuthService.generateToken(userId, guestName, PermissionLevels.READ);

  res.json({
    message: '访客登录成功',
    token,
    user: {
      userId,
      username: guestName,
      permission: PermissionLevels.READ
    },
    expiresIn: '24h'
  });
});

router.get('/verify', AuthService.authMiddleware(PermissionLevels.READ), (req, res) => {
  res.json({
    valid: true,
    user: req.user
  });
});

router.get('/users', AuthService.authMiddleware(PermissionLevels.WRITE), (req, res) => {
  try {
    const users = db.listUsers();
    res.json(users);
  } catch (error) {
    console.error('获取用户列表失败:', error);
    res.status(500).json({
      error: '获取用户列表失败'
    });
  }
});

router.put('/change-password', AuthService.authMiddleware(PermissionLevels.READ), async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    const userId = req.user.userId;

    if (!oldPassword || !newPassword) {
      return res.status(400).json({
        error: '缺少必要参数: oldPassword 和 newPassword 是必需的'
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        error: '新密码长度至少为 6 个字符'
      });
    }

    const user = db.getUserById(userId);
    if (!user) {
      return res.status(404).json({
        error: '用户不存在'
      });
    }

    const bcrypt = require('bcryptjs');
    const isOldPasswordValid = await bcrypt.compare(oldPassword, user.password_hash);
    if (!isOldPasswordValid) {
      return res.status(401).json({
        error: '原密码错误'
      });
    }

    await db.updateUserPassword(userId, newPassword);

    res.json({
      message: '密码修改成功'
    });

  } catch (error) {
    console.error('修改密码失败:', error);
    res.status(500).json({
      error: '修改密码失败，请稍后重试'
    });
  }
});

module.exports = router;
