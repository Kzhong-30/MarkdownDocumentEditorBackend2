const jwt = require('jsonwebtoken');
const config = require('../config');

const PermissionLevels = {
  READ: 'read',
  COMMENT: 'comment',
  WRITE: 'write'
};

const PermissionHierarchy = {
  [PermissionLevels.READ]: [PermissionLevels.READ],
  [PermissionLevels.COMMENT]: [PermissionLevels.READ, PermissionLevels.COMMENT],
  [PermissionLevels.WRITE]: [PermissionLevels.READ, PermissionLevels.COMMENT, PermissionLevels.WRITE]
};

class AuthService {
  static generateToken(userId, username, permission) {
    return jwt.sign(
      {
        userId,
        username,
        permission
      },
      config.jwtSecret,
      { expiresIn: config.jwtExpiresIn }
    );
  }

  static verifyToken(token) {
    try {
      return jwt.verify(token, config.jwtSecret);
    } catch (error) {
      return null;
    }
  }

  static hasPermission(userPermission, requiredPermission) {
    if (!userPermission) return false;
    
    const userPermissions = PermissionHierarchy[userPermission] || [];
    return userPermissions.includes(requiredPermission);
  }

  static canRead(userPermission) {
    return this.hasPermission(userPermission, PermissionLevels.READ);
  }

  static canComment(userPermission) {
    return this.hasPermission(userPermission, PermissionLevels.COMMENT);
  }

  static canWrite(userPermission) {
    return this.hasPermission(userPermission, PermissionLevels.WRITE);
  }

  static authMiddleware(requiredPermission = PermissionLevels.READ) {
    return (req, res, next) => {
      const authHeader = req.headers.authorization;
      
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: '未提供认证令牌' });
      }

      const token = authHeader.substring(7);
      const decoded = this.verifyToken(token);

      if (!decoded) {
        return res.status(401).json({ error: '无效或过期的令牌' });
      }

      if (!this.hasPermission(decoded.permission, requiredPermission)) {
        return res.status(403).json({ error: '权限不足' });
      }

      req.user = decoded;
      next();
    };
  }

  static wsAuthMiddleware(token) {
    if (!token) {
      return { valid: false, error: '未提供认证令牌' };
    }

    const decoded = this.verifyToken(token);
    if (!decoded) {
      return { valid: false, error: '无效或过期的令牌' };
    }

    return { valid: true, user: decoded };
  }
}

module.exports = {
  AuthService,
  PermissionLevels,
  PermissionHierarchy
};
