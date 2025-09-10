const fs = require('fs');
const path = require('path');
const chalk = require('chalk');
const inquirer = require('inquirer');
const { exec } = require('child_process');
const { promisify } = require('util');

const execAsync = promisify(exec);

class FileModifier {
    constructor() {
        this.backupDir = '.ai-chat-backups';
        this.supportedTextFiles = [
            '.js', '.jsx', '.ts', '.tsx', '.py', '.java', '.cpp', '.c', '.h', '.hpp',
            '.cs', '.php', '.rb', '.go', '.rs', '.swift', '.kt', '.scala',
            '.html', '.htm', '.css', '.scss', '.sass', '.less',
            '.json', '.xml', '.yaml', '.yml', '.toml', '.ini', '.cfg',
            '.md', '.txt', '.rtf', '.csv', '.sql', '.sh', '.bat', '.ps1',
            '.dockerfile', '.gitignore', '.env'
        ];
    }

    /**
     * Check if a file is safe to modify
     * @param {string} filePath - Path to the file
     * @returns {boolean} True if safe to modify
     */
    isSafeToModify(filePath) {
        const ext = path.extname(filePath).toLowerCase();
        const basename = path.basename(filePath).toLowerCase();
        
        // Check if it's a supported text file
        const isTextFile = this.supportedTextFiles.includes(ext) || basename.startsWith('.');
        
        // Don't modify system files, node_modules, etc.
        const unsafePaths = ['node_modules', '.git', 'dist', 'build', '.next'];
        const isUnsafePath = unsafePaths.some(unsafePath => 
            filePath.includes(unsafePath)
        );
        
        return isTextFile && !isUnsafePath;
    }

    /**
     * Create backup directory if it doesn't exist
     */
    ensureBackupDirectory() {
        const backupPath = path.join(process.cwd(), this.backupDir);
        if (!fs.existsSync(backupPath)) {
            fs.mkdirSync(backupPath, { recursive: true });
        }
        return backupPath;
    }

    /**
     * Create a backup of a file before modifying it
     * @param {string} filePath - Path to the file to backup
     * @returns {string} Path to the backup file
     */
    createBackup(filePath) {
        const backupDir = this.ensureBackupDirectory();
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const basename = path.basename(filePath);
        const backupFileName = `${basename}.${timestamp}.backup`;
        const backupPath = path.join(backupDir, backupFileName);
        
        if (fs.existsSync(filePath)) {
            fs.copyFileSync(filePath, backupPath);
            console.log(chalk.gray(`📄 Backup created: ${this.backupDir}/${backupFileName}`));
        }
        
        return backupPath;
    }

    /**
     * Parse AI response for file operations
     * @param {string} response - AI response text
     * @param {string} originalMessage - Original user message for context
     * @param {Object} projectContext - Project context if available
     * @returns {Array} Array of file operations
     */
    parseFileOperations(response, originalMessage = '', projectContext = null) {
        const operations = [];
        
        // Enhanced pattern to catch file operation formats
        const fileBlockPatterns = [
            // Standard format: ```language file:path
            /```(?:[\w]+\s+)?file:\s*([^\n\s]+)\n([\s\S]*?)```/gi
        ];
        
        for (const pattern of fileBlockPatterns) {
            let match;
            while ((match = pattern.exec(response)) !== null) {
            const filePath = match[1].trim();
            const content = match[2].trim();
            
                // Skip if it looks like a general code example or invalid path
                if (!filePath || 
                    filePath.includes('example') || 
                    filePath.includes('sample') ||
                    filePath.includes('your-file') ||
                    filePath.includes('path/to/') ||
                    filePath.length > 100) {
                continue;
            }
            
            operations.push({
                type: 'write',
                filePath: filePath,
                content: content
            });
            }
        }
        
        // Look for direct action statements in the response
        const actionPatterns = [
            /I(?:'ll|'m going to|will)\s+create\s+(?:a\s+)?(?:file\s+)?(?:called\s+)?[`"']?([^`"'\s]+\.[a-zA-Z0-9]+)[`"']?/gi,
            /Creating\s+(?:file\s+)?[`"']?([^`"'\s]+\.[a-zA-Z0-9]+)[`"']?/gi,
            /Let me create\s+(?:a\s+)?(?:file\s+)?[`"']?([^`"'\s]+\.[a-zA-Z0-9]+)[`"']?/gi
        ];
        
        for (const pattern of actionPatterns) {
            let match;
            while ((match = pattern.exec(response)) !== null) {
                const filePath = match[1].trim();
                
                // Look for associated code block
                const codeBlockPattern = new RegExp(`\`\`\`(?:[\\w]+)?\\s*\\n([\\s\\S]*?)\`\`\``, 'gi');
                const codeMatch = codeBlockPattern.exec(response);
                
                if (codeMatch) {
                    operations.push({
                        type: 'write',
                        filePath: filePath,
                        content: codeMatch[1].trim(),
                        actionBased: true
                    });
                }
            }
        }
        
        // Look for code blocks without explicit file paths but with strong context
        if (operations.length === 0) {
            const codeBlockPattern = /```(\w+)\n([\s\S]*?)```/gi;
            let codeMatch;
            
            while ((codeMatch = codeBlockPattern.exec(response)) !== null) {
                const language = codeMatch[1].toLowerCase();
                const content = codeMatch[2].trim();
                
                // Try to infer the target file from original message
                const targetFile = this.inferTargetFileFromMessage(originalMessage, language);
                
                if (targetFile) {
                    operations.push({
                        type: 'write',
                        filePath: targetFile,
                        content: content,
                        inferred: true
                    });
                    break;
                }
                
                // If we have project context, use the existing inference method
                if (projectContext) {
                    const contextTargetFile = this.inferTargetFile(originalMessage, language, projectContext);
                    if (contextTargetFile) {
                        operations.push({
                            type: 'write',
                            filePath: contextTargetFile,
                            content: content,
                            inferred: true
                        });
                        break;
                    }
                }
            }
        }
        
        // Look for explicit file operation instructions
        const lines = response.split('\n');
        for (const line of lines) {
            const lowerLine = line.toLowerCase();
            
            if (lowerLine.includes('create file') || lowerLine.includes('create a file')) {
                const fileMatch = line.match(/create.*file.*[`"']([^`"']+)[`"']/i);
                if (fileMatch) {
                    operations.push({
                        type: 'create',
                        filePath: fileMatch[1],
                        content: ''
                    });
                }
            }
            
            if (lowerLine.includes('delete file') || lowerLine.includes('remove file')) {
                const fileMatch = line.match(/(?:delete|remove).*file.*[`"']([^`"']+)[`"']/i);
                if (fileMatch) {
                    operations.push({
                        type: 'delete',
                        filePath: fileMatch[1]
                    });
                }
            }
        }
        
        return operations;
    }
    
    /**
     * Infer target file from user message and language
     * @param {string} originalMessage - Original user message
     * @param {string} language - Programming language
     * @returns {string|null} Inferred file path or null
     */
    inferTargetFileFromMessage(originalMessage, language) {
        const lowerMessage = originalMessage.toLowerCase();
        
        // Look for explicit file mentions in the message
        const filePattern = /(?:create|write|modify|update|edit|in|for)\s+(?:a\s+)?(?:file\s+)?(?:called\s+)?[`"']?([^\s`"']+\.[a-zA-Z0-9]+)[`"']?/gi;
        let match;
        while ((match = filePattern.exec(originalMessage)) !== null) {
            return match[1];
        }
        
        // Try to create a reasonable filename based on the request and language
        const extensionMap = {
            'python': 'py',
            'javascript': 'js',
            'typescript': 'ts',
            'java': 'java',
            'cpp': 'cpp',
            'c': 'c',
            'csharp': 'cs',
            'php': 'php',
            'ruby': 'rb',
            'go': 'go',
            'rust': 'rs',
            'swift': 'swift',
            'html': 'html',
            'css': 'css',
            'json': 'json',
            'yaml': 'yml',
            'markdown': 'md'
        };
        
        const extension = extensionMap[language];
        if (!extension) return null;
        
        // Generate a filename based on the request
        if (lowerMessage.includes('config')) return `config.${extension}`;
        if (lowerMessage.includes('test')) return `test.${extension}`;
        if (lowerMessage.includes('main')) return `main.${extension}`;
        if (lowerMessage.includes('index')) return `index.${extension}`;
        if (lowerMessage.includes('app')) return `app.${extension}`;
        if (lowerMessage.includes('server')) return `server.${extension}`;
        if (lowerMessage.includes('client')) return `client.${extension}`;
        if (lowerMessage.includes('utils') || lowerMessage.includes('utility')) return `utils.${extension}`;
        if (lowerMessage.includes('helper')) return `helper.${extension}`;
        
        // Default filename
        return `new-file.${extension}`;
    }

    /**
     * Try to infer the target file from user message, language, and project context
     * @param {string} originalMessage - Original user message
     * @param {string} language - Programming language from code block
     * @param {Object} projectContext - Project context with file information
     * @returns {string|null} Inferred file path or null
     */
    inferTargetFile(originalMessage, language, projectContext) {
        if (!projectContext || !projectContext.files) {
            return null;
        }
        
        const lowerMessage = originalMessage.toLowerCase();
        
        // Look for explicit file mentions in the message
        for (const file of projectContext.files) {
            const fileName = file.path.toLowerCase();
            if (lowerMessage.includes(fileName) || lowerMessage.includes(fileName.replace(/\.[^.]+$/, ''))) {
                return file.path;
            }
        }
        
        // Try to match by language/extension
        const extensionMap = {
            'python': ['.py'],
            'javascript': ['.js', '.jsx'],
            'typescript': ['.ts', '.tsx'],
            'java': ['.java'],
            'cpp': ['.cpp', '.c++'],
            'c': ['.c'],
            'csharp': ['.cs'],
            'php': ['.php'],
            'ruby': ['.rb'],
            'go': ['.go'],
            'rust': ['.rs'],
            'swift': ['.swift'],
            'html': ['.html', '.htm'],
            'css': ['.css', '.scss', '.sass'],
            'json': ['.json'],
            'yaml': ['.yml', '.yaml'],
            'markdown': ['.md']
        };
        
        const targetExtensions = extensionMap[language] || [];
        
        // Find files with matching extensions
        const matchingFiles = projectContext.files.filter(file => {
            const ext = require('path').extname(file.path).toLowerCase();
            return targetExtensions.includes(ext);
        });
        
        if (matchingFiles.length === 1) {
            return matchingFiles[0].path;
        }
        
        // If multiple matches, prefer main files
        const mainFiles = matchingFiles.filter(file => {
            const baseName = require('path').basename(file.path, require('path').extname(file.path)).toLowerCase();
            return ['main', 'index', 'app'].includes(baseName);
        });
        
        if (mainFiles.length > 0) {
            return mainFiles[0].path;
        }
        
        // Return the first match if any
        return matchingFiles.length > 0 ? matchingFiles[0].path : null;
    }

    /**
     * Execute file operations with user confirmation
     * @param {Array} operations - Array of file operations
     * @param {string} originalMessage - Original user message for context
     * @returns {Promise<boolean>} True if operations were executed
     */
    async executeOperations(operations, originalMessage) {
        if (operations.length === 0) {
            return false;
        }
        
        console.log(chalk.yellow('\n🔧 File modifications detected in AI response:'));
        
        // Show operations to user
        operations.forEach((op, index) => {
            switch (op.type) {
                case 'write':
                case 'create':
                    console.log(chalk.cyan(`${index + 1}. ${op.type === 'create' ? 'Create' : 'Modify'} file: ${op.filePath}`));
                    break;
                case 'delete':
                    console.log(chalk.red(`${index + 1}. Delete file: ${op.filePath}`));
                    break;
            }
        });
        
        const { shouldProceed } = await inquirer.prompt([
            {
                type: 'confirm',
                name: 'shouldProceed',
                message: 'Do you want to apply these file changes?',
                default: false
            }
        ]);
        
        if (!shouldProceed) {
            console.log(chalk.yellow('📝 File changes cancelled by user.'));
            return false;
        }
        
        // Execute operations
        let successCount = 0;
        for (const operation of operations) {
            try {
                const success = await this.executeOperation(operation);
                if (success) successCount++;
            } catch (error) {
                console.error(chalk.red(`✗ Error executing operation on ${operation.filePath}:`), error.message);
            }
        }
        
        if (successCount > 0) {
            console.log(chalk.green(`✓ Successfully applied ${successCount} file change(s).`));
            console.log(chalk.gray(`📁 Backups stored in: ${this.backupDir}/`));
        }
        
        return successCount > 0;
    }

    /**
     * Execute a single file operation
     * @param {Object} operation - File operation object
     * @returns {Promise<boolean>} True if successful
     */
    async executeOperation(operation) {
        const { type, filePath, content } = operation;
        const fullPath = path.resolve(filePath);
        
        switch (type) {
            case 'write':
            case 'create':
                if (!this.isSafeToModify(fullPath)) {
                    console.log(chalk.yellow(`⚠️  Skipping unsafe file: ${filePath}`));
                    return false;
                }
                
                // Create backup if file exists
                if (fs.existsSync(fullPath)) {
                    this.createBackup(fullPath);
                }
                
                // Ensure directory exists
                const dir = path.dirname(fullPath);
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }
                
                // Write the file
                fs.writeFileSync(fullPath, content, 'utf8');
                console.log(chalk.green(`✓ ${type === 'create' ? 'Created' : 'Modified'}: ${filePath}`));
                return true;
                
            case 'delete':
                if (!this.isSafeToModify(fullPath)) {
                    console.log(chalk.yellow(`⚠️  Skipping unsafe file deletion: ${filePath}`));
                    return false;
                }
                
                if (fs.existsSync(fullPath)) {
                    this.createBackup(fullPath);
                    fs.unlinkSync(fullPath);
                    console.log(chalk.green(`✓ Deleted: ${filePath}`));
                    return true;
                } else {
                    console.log(chalk.yellow(`⚠️  File not found: ${filePath}`));
                    return false;
                }
                
            default:
                console.log(chalk.red(`✗ Unknown operation type: ${type}`));
                return false;
        }
    }

    /**
     * Execute a shell command safely with user confirmation
     * @param {string} command - Command to execute
     * @param {string} description - Description of what the command does
     * @param {boolean} skipConfirmation - Skip user confirmation for automated operations
     * @returns {Promise<Object>} Result object with success, stdout, stderr
     */
    async executeShellCommand(command, description, skipConfirmation = false) {
        console.log(chalk.yellow(`\n🔧 ${description}`));
        console.log(chalk.gray(`Command: ${command}`));
        
        if (!skipConfirmation) {
            const { shouldProceed } = await inquirer.prompt([
                {
                    type: 'confirm',
                    name: 'shouldProceed',
                    message: 'Do you want to execute this command?',
                    default: true // Changed to true for better UX
                }
            ]);
            
            if (!shouldProceed) {
                console.log(chalk.yellow('📝 Command cancelled by user.'));
                return { success: false, cancelled: true };
            }
        }
        
        try {
            // Enhance command execution for Windows compatibility
            const execOptions = {
                cwd: process.cwd(),
                timeout: 10000, // 10 second timeout
                windowsHide: true
            };
            
            // For Windows, use cmd /c to ensure proper command execution
            const finalCommand = process.platform === 'win32' && !command.startsWith('cmd') 
                ? `cmd /c "${command}"` 
                : command;
            
            const { stdout, stderr } = await execAsync(finalCommand, execOptions);
            
            if (stdout && stdout.trim()) {
                console.log(chalk.green('✓ Command output:'));
                console.log(stdout.trim());
            }
            
            if (stderr && stderr.trim()) {
                // Some commands output informational messages to stderr
                console.log(chalk.yellow('⚠️ Command messages:'));
                console.log(stderr.trim());
            }
            
            console.log(chalk.green(`✓ ${description} completed successfully`));
            return { success: true, stdout, stderr };
            
        } catch (error) {
            console.error(chalk.red(`✗ Command failed: ${error.message}`));
            
            // Provide more helpful error information
            if (error.code === 'ENOENT') {
                console.error(chalk.red('Command not found. Make sure the command is available on your system.'));
            } else if (error.killed) {
                console.error(chalk.red('Command was terminated (timeout or killed).'));
            }
            
            return { success: false, error: error.message, code: error.code };
        }
    }

    /**
     * Parse file system operations from AI response
     * @param {string} response - AI response text
     * @param {string} originalMessage - Original user message
     * @returns {Array} Array of file system operations
     */
    parseFileSystemOperations(response, originalMessage) {
        const operations = [];
        const lowerMessage = originalMessage.toLowerCase();
        const lowerResponse = response.toLowerCase();
        
        // Detect rename operations
        if (lowerMessage.includes('rename') || lowerMessage.includes('change name') || lowerMessage.includes('change filename')) {
            const renamePatterns = [
                /rename\s+(?:file\s+)?[`"']?([^`"'\s]+)[`"']?\s+to\s+[`"']?([^`"'\s]+)[`"']?/i,
                /change\s+(?:the\s+)?(?:file\s+)?name\s+(?:of\s+)?[`"']?([^`"'\s]+)[`"']?\s+to\s+[`"']?([^`"'\s]+)[`"']?/i,
                /mv\s+([^\s]+)\s+([^\s]+)/i
            ];
            
            for (const pattern of renamePatterns) {
                const match = originalMessage.match(pattern) || response.match(pattern);
                if (match) {
                    operations.push({
                        type: 'rename',
                        oldPath: match[1],
                        newPath: match[2],
                        description: `Rename ${match[1]} to ${match[2]}`
                    });
                }
            }
        }
        
        // Detect move operations
        if (lowerMessage.includes('move') || lowerMessage.includes('relocate')) {
            const movePatterns = [
                /move\s+(?:file\s+)?[`"']?([^`"'\s]+)[`"']?\s+to\s+[`"']?([^`"'\s]+)[`"']?/i,
                /relocate\s+(?:file\s+)?[`"']?([^`"'\s]+)[`"']?\s+to\s+[`"']?([^`"'\s]+)[`"']?/i
            ];
            
            for (const pattern of movePatterns) {
                const match = originalMessage.match(pattern) || response.match(pattern);
                if (match) {
                    operations.push({
                        type: 'move',
                        oldPath: match[1],
                        newPath: match[2],
                        description: `Move ${match[1]} to ${match[2]}`
                    });
                }
            }
        }
        
        // Detect copy operations
        if (lowerMessage.includes('copy') || lowerMessage.includes('duplicate')) {
            const copyPatterns = [
                /copy\s+(?:file\s+)?[`"']?([^`"'\s]+)[`"']?\s+to\s+[`"']?([^`"'\s]+)[`"']?/i,
                /duplicate\s+(?:file\s+)?[`"']?([^`"'\s]+)[`"']?(?:\s+(?:as|to)\s+[`"']?([^`"'\s]+)[`"']?)?/i,
                /cp\s+([^\s]+)\s+([^\s]+)/i
            ];
            
            for (const pattern of copyPatterns) {
                const match = originalMessage.match(pattern) || response.match(pattern);
                if (match) {
                    const newPath = match[2] || `${match[1]}_copy`;
                    operations.push({
                        type: 'copy',
                        oldPath: match[1],
                        newPath: newPath,
                        description: `Copy ${match[1]} to ${newPath}`
                    });
                }
            }
        }
        
        // Detect delete operations
        if (lowerMessage.includes('delete') || lowerMessage.includes('remove') || lowerMessage.includes('rm ')) {
            const deletePatterns = [
                /(?:delete|remove)\s+(?:file\s+)?[`"']?([^`"'\s]+(?:\.[a-zA-Z0-9]+)?)[`"']?/i,
                /rm\s+[`"']?([^`"'\s]+)[`"']?/i
            ];
            
            for (const pattern of deletePatterns) {
                const match = originalMessage.match(pattern) || response.match(pattern);
                if (match) {
                    operations.push({
                        type: 'delete',
                        oldPath: match[1],
                        description: `Delete ${match[1]}`
                    });
                }
            }
        }
        
        // Detect directory operations
        if (lowerMessage.includes('create directory') || lowerMessage.includes('make directory') || lowerMessage.includes('mkdir') || 
            (lowerMessage.includes('create') && (lowerMessage.includes('directory') || lowerMessage.includes('folder')))) {
            const dirPatterns = [
                /(?:create|make)\s+(?:directory|folder)\s+(?:called\s+)?[`"']?([^`"'\s]+)[`"']?/i,
                /mkdir\s+([^\s]+)/i,
                /create\s+.*?(?:directory|folder).*?(?:called\s+)?[`"']?([a-zA-Z0-9_-]+)[`"']?/i
            ];
            
            for (const pattern of dirPatterns) {
                const match = originalMessage.match(pattern) || response.match(pattern);
                if (match) {
                    operations.push({
                        type: 'mkdir',
                        path: match[1],
                        description: `Create directory ${match[1]}`
                    });
                }
            }
        }
        
        return operations;
    }

    /**
     * Execute file system operations
     * @param {Array} operations - Array of file system operations
     * @returns {Promise<boolean>} True if operations were executed successfully
     */
    async executeFileSystemOperations(operations) {
        if (operations.length === 0) {
            return false;
        }
        
        console.log(chalk.yellow('\n🗂️ File system operations detected:'));
        
        // Show operations to user
        operations.forEach((op, index) => {
            console.log(chalk.cyan(`${index + 1}. ${op.description}`));
        });
        
        const { shouldProceed } = await inquirer.prompt([
            {
                type: 'confirm',
                name: 'shouldProceed',
                message: 'Do you want to apply these file system changes?',
                default: false
            }
        ]);
        
        if (!shouldProceed) {
            console.log(chalk.yellow('📝 File system changes cancelled by user.'));
            return false;
        }
        
        // Execute operations
        let successCount = 0;
        for (const operation of operations) {
            try {
                const success = await this.executeFileSystemOperation(operation);
                if (success) successCount++;
            } catch (error) {
                console.error(chalk.red(`✗ Error executing ${operation.type} operation:`), error.message);
            }
        }
        
        if (successCount > 0) {
            console.log(chalk.green(`✓ Successfully applied ${successCount} file system change(s).`));
        }
        
        return successCount > 0;
    }

    /**
     * Execute a single file system operation using child process
     * @param {Object} operation - File system operation object
     * @returns {Promise<boolean>} True if successful
     */
    async executeFileSystemOperation(operation) {
        const { type, oldPath, newPath, path: dirPath, description } = operation;
        
        try {
            switch (type) {
                case 'rename':
                    if (!fs.existsSync(oldPath)) {
                        console.log(chalk.yellow(`⚠️ File not found: ${oldPath}`));
                        return false;
                    }
                    
                    // Create backup before renaming
                    this.createBackup(oldPath);
                    
                    // Use child process for cross-platform file renaming
                    const renameCommand = process.platform === 'win32' 
                        ? `ren "${path.basename(oldPath)}" "${path.basename(newPath)}"` 
                        : `mv "${oldPath}" "${newPath}"`;
                    
                    const renameResult = await this.executeShellCommand(renameCommand, description);
                    return renameResult.success;
                
                case 'move':
                    if (!fs.existsSync(oldPath)) {
                        console.log(chalk.yellow(`⚠️ File not found: ${oldPath}`));
                        return false;
                    }
                    
                    // Create backup before moving
                    this.createBackup(oldPath);
                    
                    // Ensure destination directory exists using child process
                    const destDir = path.dirname(newPath);
                    const mkdirCommand = process.platform === 'win32' 
                        ? `mkdir "${destDir}"` 
                        : `mkdir -p "${destDir}"`;
                    
                    if (!fs.existsSync(destDir)) {
                        await this.executeShellCommand(mkdirCommand, `Create directory ${destDir}`);
                    }
                    
                    const moveCommand = process.platform === 'win32' 
                        ? `move "${oldPath}" "${newPath}"` 
                        : `mv "${oldPath}" "${newPath}"`;
                    
                    const moveResult = await this.executeShellCommand(moveCommand, description);
                    return moveResult.success;
                
                case 'copy':
                    if (!fs.existsSync(oldPath)) {
                        console.log(chalk.yellow(`⚠️ File not found: ${oldPath}`));
                        return false;
                    }
                    
                    // Ensure destination directory exists using child process
                    const copyDestDir = path.dirname(newPath);
                    const copyMkdirCommand = process.platform === 'win32' 
                        ? `mkdir "${copyDestDir}"` 
                        : `mkdir -p "${copyDestDir}"`;
                    
                    if (!fs.existsSync(copyDestDir)) {
                        await this.executeShellCommand(copyMkdirCommand, `Create directory ${copyDestDir}`);
                    }
                    
                    const copyCommand = process.platform === 'win32' 
                        ? `copy "${oldPath}" "${newPath}"` 
                        : `cp "${oldPath}" "${newPath}"`;
                    
                    const copyResult = await this.executeShellCommand(copyCommand, description);
                    return copyResult.success;
                
                case 'delete':
                    if (!fs.existsSync(oldPath)) {
                        console.log(chalk.yellow(`⚠️ File not found: ${oldPath}`));
                        return false;
                    }
                    
                    // Create backup before deleting
                    this.createBackup(oldPath);
                    
                    const deleteCommand = process.platform === 'win32' 
                        ? `del "${oldPath}"` 
                        : `rm "${oldPath}"`;
                    
                    const deleteResult = await this.executeShellCommand(deleteCommand, description);
                    return deleteResult.success;
                
                case 'mkdir':
                    const createDirCommand = process.platform === 'win32' 
                        ? `mkdir "${dirPath}"` 
                        : `mkdir -p "${dirPath}"`;
                    
                    if (fs.existsSync(dirPath)) {
                        console.log(chalk.yellow(`⚠️ Directory already exists: ${dirPath}`));
                        return false;
                    }
                    
                    const mkdirResult = await this.executeShellCommand(createDirCommand, description);
                    return mkdirResult.success;
                
                default:
                    console.log(chalk.red(`✗ Unknown file system operation: ${type}`));
                    return false;
            }
        } catch (error) {
            console.error(chalk.red(`✗ Error executing ${type} operation:`), error.message);
            return false;
        }
    }

    /**
     * Detect if user message is requesting file modifications or file system operations
     * @param {string} message - User message
     * @returns {boolean} True if message requests file modifications or file system operations
     */
    isFileModificationRequest(message) {
        const lowerMessage = message.toLowerCase();
        
        const modificationKeywords = [
            'create file', 'write file', 'modify file', 'update file', 'edit file',
            'create a', 'write a', 'make a', 'generate a',
            'create', 'make', 'write', 'generate', 'build',
            'make changes', 'apply changes', 'implement', 'add feature',
            'fix bug', 'fix issue', 'refactor', 'improve code',
            'generate code', 'write code', 'create function',
            'add method', 'update function', 'change', 'modify'
        ];
        
        const fileSystemKeywords = [
            'rename', 'change name', 'change filename', 'move file', 'relocate',
            'copy file', 'duplicate', 'create directory', 'make directory', 'mkdir',
            'delete file', 'remove file', 'delete', 'remove', 'rm ', 'mv ', 'cp '
        ];
        
        const allKeywords = [...modificationKeywords, ...fileSystemKeywords];
        return allKeywords.some(keyword => lowerMessage.includes(keyword));
    }
}

module.exports = FileModifier;
