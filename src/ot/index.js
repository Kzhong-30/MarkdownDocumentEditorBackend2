class Operation {
  constructor(type, position, char = null) {
    this.type = type;
    this.position = position;
    this.char = char;
  }

  static insert(position, char) {
    return new Operation('insert', position, char);
  }

  static delete(position) {
    return new Operation('delete', position);
  }

  static retain(position) {
    return new Operation('retain', position);
  }

  apply(document) {
    const chars = document.split('');
    
    switch (this.type) {
      case 'insert':
        if (this.position < 0 || this.position > chars.length) {
          throw new Error(`Invalid insert position: ${this.position}`);
        }
        chars.splice(this.position, 0, this.char);
        return chars.join('');
      
      case 'delete':
        if (this.position < 0 || this.position >= chars.length) {
          throw new Error(`Invalid delete position: ${this.position}`);
        }
        chars.splice(this.position, 1);
        return chars.join('');
      
      case 'retain':
        return document;
      
      default:
        throw new Error(`Unknown operation type: ${this.type}`);
    }
  }

  toJSON() {
    return {
      type: this.type,
      position: this.position,
      char: this.char
    };
  }

  static fromJSON(json) {
    return new Operation(json.type, json.position, json.char);
  }
}

class OperationalTransformation {
  static transform(op1, op2) {
    if (op1.type === 'insert' && op2.type === 'insert') {
      if (op1.position < op2.position) {
        return Operation.insert(op2.position + 1, op2.char);
      } else if (op1.position > op2.position) {
        return op2;
      } else {
        return Operation.insert(op2.position + 1, op2.char);
      }
    }

    if (op1.type === 'insert' && op2.type === 'delete') {
      if (op1.position <= op2.position) {
        return Operation.delete(op2.position + 1);
      } else {
        return op2;
      }
    }

    if (op1.type === 'delete' && op2.type === 'insert') {
      if (op1.position < op2.position) {
        return Operation.insert(op2.position - 1, op2.char);
      } else {
        return op2;
      }
    }

    if (op1.type === 'delete' && op2.type === 'delete') {
      if (op1.position < op2.position) {
        return Operation.delete(op2.position - 1);
      } else if (op1.position > op2.position) {
        return op2;
      } else {
        return Operation.retain(0);
      }
    }

    if (op1.type === 'retain' || op2.type === 'retain') {
      return op2;
    }

    return op2;
  }

  static compose(op1, op2) {
    if (op1.type === 'retain') return op2;
    if (op2.type === 'retain') return op1;

    if (op1.type === 'insert' && op2.type === 'insert') {
      if (op1.position < op2.position) {
        return [
          Operation.insert(op1.position, op1.char),
          Operation.insert(op2.position + 1, op2.char)
        ];
      } else if (op1.position > op2.position) {
        return [op2, op1];
      } else {
        return [
          Operation.insert(op2.position, op2.char),
          Operation.insert(op2.position + 1, op1.char)
        ];
      }
    }

    if (op1.type === 'insert' && op2.type === 'delete') {
      if (op1.position === op2.position) {
        return Operation.retain(0);
      } else if (op1.position < op2.position) {
        return Operation.delete(op2.position - 1);
      } else {
        return [op1, Operation.delete(op2.position)];
      }
    }

    if (op1.type === 'delete' && op2.type === 'insert') {
      if (op1.position === op2.position) {
        return [
          Operation.insert(op2.position, op2.char),
          Operation.delete(op2.position + 1)
        ];
      } else if (op1.position < op2.position) {
        return [
          Operation.insert(op2.position - 1, op2.char),
          op1
        ];
      } else {
        return [op2, op1];
      }
    }

    if (op1.type === 'delete' && op2.type === 'delete') {
      if (op1.position === op2.position) {
        return op1;
      } else if (op1.position < op2.position) {
        return [op1, Operation.delete(op2.position - 1)];
      } else {
        return [op2, Operation.delete(op1.position - 1)];
      }
    }

    return [op1, op2];
  }

  static applyOperations(document, operations) {
    let result = document;
    for (const op of operations) {
      result = op.apply(result);
    }
    return result;
  }

  static transformOperations(serverOps, clientOps) {
    const transformedClientOps = [];
    let currentServerOps = [...serverOps];

    for (const clientOp of clientOps) {
      let transformedOp = clientOp;
      for (const serverOp of currentServerOps) {
        transformedOp = this.transform(serverOp, transformedOp);
      }
      transformedClientOps.push(transformedOp);
      
      currentServerOps = currentServerOps.map(serverOp => 
        this.transform(clientOp, serverOp)
      );
    }

    return {
      transformedClientOps,
      transformedServerOps: currentServerOps
    };
  }
}

module.exports = {
  Operation,
  OperationalTransformation
};
