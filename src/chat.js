const Groq = require('groq-sdk');
const inquirer = require('inquirer');
const chalk = require('chalk');
const ConfigManager = require('./config');
const FileContextManager = require('./fileContext');
const FileModifier = require('./fileModifier');

class ChatInterface {
    constructor() {
        this.configManager = new ConfigManager();
        this.fileContextManager = new FileContextManager();
        this.fileModifier = new FileModifier();
        this.groq = null;
        this.chatHistory = [];
        this.contextEnabled = false;
    }

    /**
     * Initialize the Groq AI client
     */
    async initialize() {
        try {
            const apiKey = this.configManager.getApiKey();
            
            this.groq = new Groq({
                apiKey: apiKey
            });
            
            return true;
        } catch (error) {
            throw new Error(`Failed to initialize AI client: ${error.message}`);
        }
    }

    /**
     * Send a message and get response
     * @param {string} message - The user's message
     * @returns {Promise<string>} The AI's response
     */
    async sendMessage(message) {
        if (!this.groq) {
            throw new Error('Chat not initialized. Please run initialize() first.');
        }

        try {
            // Add system context for better AI behavior if this is the first message
            if (this.chatHistory.length === 0) {
                this.chatHistory.push({
                    role: 'system',
                    content: 'You are a helpful AI assistant. When users ask you to create or modify files, use the format ```language file:filename to trigger actual file creation. Be accurate, helpful, and concise in your responses.'
                });
            }
            
            // Add user message to history
            this.chatHistory.push({ role: 'user', content: message });
            
            const modelName = this.configManager.getModel();
            const completion = await this.groq.chat.completions.create({
                messages: this.chatHistory,
                model: modelName,
                max_tokens: 2000, // Increased for better responses
                temperature: 0.3, // Lower temperature for more focused responses
                top_p: 0.9,
                frequency_penalty: 0.1 // Reduce repetition
            });
            
            const response = completion.choices[0].message.content;
            
            // Add assistant response to history
            this.chatHistory.push({ role: 'assistant', content: response });
            
            return response;
        } catch (error) {
            if (error.status === 401) {
                throw new Error('Invalid API key. Please check your Groq API key and try again.');
            } else if (error.status === 429) {
                throw new Error('API rate limit exceeded. Please try again later.');
            } else if (error.status === 413 || error.message.includes('Request too large')) {
                throw new Error('Message too large for the model. Try asking a more specific question or use fewer context files.');
            } else if (error.message.includes('content_filter')) {
                throw new Error('Message blocked by content filters. Please try rephrasing your question.');
            } else {
                throw new Error(`API Error: ${error.message}`);
            }
        }
    }

    /**
     * Display ASCII art banner
     */
    displayBanner() {
        const banner = `
 ██████╗ ██╗         ██████╗██╗     ██╗
██╔══██╗██║        ██╔════╝██║     ██║
██████╔╝██║        ██║     ██║     ██║
██╔══██╗██║        ██║     ██║     ██║
██║  ██║██║        ╚██████╗███████╗██║
╚═╝  ╚═╝╚═╝         ╚═════╝╚══════╝╚═╝
`;
        console.log(chalk.cyan(banner));
        console.log(chalk.yellow('         AI Chat CLI - OSS Powered CLI'));
        console.log(chalk.gray('━'.repeat(50)));
    }

    /**
     * Determine if the message is asking about the current project/codebase
     * @param {string} message - User message
     * @returns {boolean} True if message appears to be about the current project
     */
    isProjectRelatedQuery(message) {
        const lowerMessage = message.toLowerCase();
        
        // Strong indicators that the question is about the current project
        const projectIndicators = [
            'this project', 'this code', 'this file', 'this repo', 'this repository',
            'my project', 'my code', 'my file', 'my repo', 'my repository',
            'current project', 'current code', 'current directory',
            'explain this', 'analyze this', 'review this', 'what does this do',
            'how does this work', 'what is this', 'describe this'
        ];
        
        // Direct project-related keywords
        const projectKeywords = [
            'implement', 'fix', 'bug', 'refactor', 'improve', 'optimize',
            'package.json', 'dependencies', 'scripts', 'build', 'test',
            'function', 'class', 'component', 'module', 'variable',
            'structure', 'architecture', 'setup', 'configuration'
        ];
        
        // General knowledge indicators (should NOT use project context)
        const generalKnowledgeIndicators = [
            'what is artificial intelligence', 'what is ai', 'what is machine learning',
            'what is programming', 'what is javascript', 'what is python',
            'explain artificial intelligence', 'explain machine learning',
            'how does ai work', 'how does machine learning work',
            'define', 'tell me about', 'what are the benefits of',
            'what are the advantages of', 'what are the disadvantages of'
        ];
        
        // File operation indicators (should NOT use project context)
        const fileOperationIndicators = [
            'rename', 'move file', 'copy file', 'delete file', 'create directory',
            'mkdir', 'rm ', 'mv ', 'cp ', 'shell command', 'create file', 'write file',
            'create a file', 'write a file', 'make a file', 'generate file',
            'create a simple', 'write a simple', 'create simple', 'write simple'
        ];
        
        // Check if it's a general knowledge question first
        const isGeneralQuestion = generalKnowledgeIndicators.some(indicator => 
            lowerMessage.includes(indicator)
        );
        
        // Check if it's a file operation request
        const isFileOperation = fileOperationIndicators.some(indicator => 
            lowerMessage.includes(indicator)
        );
        
        if (isGeneralQuestion || isFileOperation) {
            return false; // Don't use project context for general questions or file operations
        }
        
        // Check for strong project indicators
        const hasStrongProjectIndicator = projectIndicators.some(indicator => 
            lowerMessage.includes(indicator)
        );
        
        if (hasStrongProjectIndicator) {
            return true; // Definitely about the project
        }
        
        // Check for project keywords + has relevant files
        const hasProjectKeywords = projectKeywords.some(keyword => 
            lowerMessage.includes(keyword)
        );
        
        return hasProjectKeywords && this.fileContextManager.hasRelevantFiles();
    }

    /**
     * Send message with automatic fallback for token limits
     * @param {string} message - User message
     * @param {boolean} useMinimalContext - Force minimal context
     * @returns {Promise<string>} AI response
     */
    async sendMessageWithFallback(message, useMinimalContext = false) {
        try {
            const processedMessage = await this.processMessageWithContext(message, useMinimalContext);
            return await this.sendMessage(processedMessage);
        } catch (error) {
            if ((error.status === 413 || error.message.includes('Request too large')) && !useMinimalContext) {
                console.log(chalk.yellow('\n⚠️  Request too large, retrying with minimal context...'));
                return await this.sendMessageWithFallback(message, true);
            }
            throw error;
        }
    }

    /**
     * Check if message needs context and process accordingly
     * @param {string} message - User message
     * @param {boolean} useMinimalContext - Force minimal context
     * @returns {Promise<string>} Processed message (with context if needed)
     */
    async processMessageWithContext(message, useMinimalContext = false) {
        const needsContext = this.isProjectRelatedQuery(message);
        const isModificationRequest = this.fileModifier.isFileModificationRequest(message);
        
        // Build system context about AI capabilities
        let systemContext = '';
        
        if (isModificationRequest) {
            systemContext = `
SYSTEM CONTEXT: You are an AI assistant with DIRECT file operation capabilities. When users request file operations, you MUST take action by using the special file format:

FILE CREATION FORMAT (MANDATORY):
When creating/modifying files, use this EXACT format:

\`\`\`[language] file:[filename]
[file content here]
\`\`\`

EXAMPLES:
\`\`\`javascript file:hello.js
console.log('Hello World!');
\`\`\`

\`\`\`python file:main.py
print("Hello World!")
\`\`\`

RULES:
1. ALWAYS use "file:" prefix in code blocks for file operations
2. Say "I'll create [filename] for you:" before showing the code
3. Never just provide examples - CREATE actual files
4. Be direct and take immediate action
5. For file system operations (rename, move, copy, delete), be explicit about what you're doing
6. When user asks to rename/delete/move files, acknowledge the action clearly

Current directory: ${process.cwd()}
Available files: ${this.getAvailableFiles()}

USER REQUEST: `;
        }
        
        if (needsContext && !useMinimalContext) {
            console.log(chalk.gray('\n📁 Including project context for better assistance...'));
            const contextualPrompt = this.fileContextManager.getContextAwarePrompt(message);
            return systemContext + contextualPrompt;
        } else if (needsContext && useMinimalContext) {
            console.log(chalk.gray('\n📁 Using minimal context (package.json only)...'));
            const minimalContext = this.fileContextManager.getMinimalContext(message);
            return systemContext + minimalContext;
        } else {
            return systemContext + message;
        }
    }
    
    /**
     * Get a list of available files in the current directory
     * @returns {string} Formatted list of files
     */
    getAvailableFiles() {
        try {
            const fs = require('fs');
            const files = fs.readdirSync(process.cwd())
                .filter(file => !file.startsWith('.') && !file.includes('node_modules'))
                .slice(0, 10); // Limit to first 10 files to avoid token issues
            return files.length > 0 ? files.join(', ') : 'No visible files';
        } catch (error) {
            return 'Unable to read directory';
        }
    }

    /**
     * Start an interactive chat session
     */
    async startInteractiveChat() {
        // Display ASCII banner
        this.displayBanner();
        
        console.log(chalk.green('🤖 Interactive Mode'));
        console.log(chalk.gray('Type "exit" or "quit" to end the conversation'));
        
        // Check if current directory has project files
        const hasFiles = this.fileContextManager.hasRelevantFiles();
        if (hasFiles) {
            console.log(chalk.blue('📁 Project files detected! I can help with project-specific questions.'));
        }
        console.log();

        try {
            await this.initialize();
            const modelName = this.configManager.getModel();
            console.log(chalk.green(`✓ Connected to Groq API (${modelName})\n`));
            
            // Send welcome message
            console.log(chalk.blue('🌟 Welcome! I\'m your AI assistant powered by OSS models via Groq.'));
            if (hasFiles) {
                console.log(chalk.blue('I can analyze your project files and answer questions about your code!'));
            } else {
                console.log(chalk.blue('I can help with coding, writing, analysis, creative tasks, and much more!'));
            }
            console.log(chalk.gray('What would you like to talk about today?\n'));
        } catch (error) {
            console.error(chalk.red('✗ Failed to initialize:'), error.message);
            return;
        }

        while (true) {
            try {
                const { message } = await inquirer.prompt([
                    {
                        type: 'input',
                        name: 'message',
                        message: chalk.blue('You:'),
                        validate: (input) => {
                            if (!input.trim()) {
                                return 'Please enter a message';
                            }
                            return true;
                        }
                    }
                ]);

                const trimmedMessage = message.trim().toLowerCase();
                if (trimmedMessage === 'exit' || trimmedMessage === 'quit') {
                    console.log(chalk.yellow('Goodbye! 👋'));
                    break;
                }

                // Show thinking indicator
                process.stdout.write(chalk.gray('🤔 Thinking...'));

                try {
                    // Check if this is a file modification request
                    const isModificationRequest = this.fileModifier.isFileModificationRequest(message);
                    
                    // Process message with context and fallback if needed
                    const response = await this.sendMessageWithFallback(message);
                    
                    // Clear the thinking indicator
                    process.stdout.write('\r' + ' '.repeat(20) + '\r');
                    
                    console.log(chalk.green('AI:'), response);
                    console.log(); // Empty line for better readability
                    
                    // If this was a modification request, parse and execute operations
                    if (isModificationRequest) {
                        const operations = this.fileModifier.parseFileOperations(response);
                        const fileSystemOperations = this.fileModifier.parseFileSystemOperations(response, message);
                        
                        if (operations.length > 0) {
                            await this.fileModifier.executeOperations(operations, message);
                        }
                        
                        if (fileSystemOperations.length > 0) {
                            await this.fileModifier.executeFileSystemOperations(fileSystemOperations);
                        }
                    }
                } catch (error) {
                    // Clear the thinking indicator
                    process.stdout.write('\r' + ' '.repeat(20) + '\r');
                    
                    console.error(chalk.red('✗ Error:'), error.message);
                    console.log(); // Empty line for better readability
                }
            } catch (error) {
                if (error.isTtyError) {
                    console.error(chalk.red('✗ Interactive mode not supported in this terminal'));
                    break;
                } else {
                    console.error(chalk.red('✗ Unexpected error:'), error.message);
                }
            }
        }
    }

    /**
     * Send a single message and get response (non-interactive mode)
     * @param {string} message - The message to send
     */
    async sendSingleMessage(message) {
        try {
            await this.initialize();
            console.log(chalk.blue('You:'), message);
            console.log(chalk.gray('🤔 Thinking...'));
            
            // Check if this is a file modification request
            const isModificationRequest = this.fileModifier.isFileModificationRequest(message);
            
            // Process message with context and fallback if needed
            const response = await this.sendMessageWithFallback(message);
            console.log(chalk.green('AI:'), response);
            
            // If this was a modification request, parse and execute operations
            if (isModificationRequest) {
                const operations = this.fileModifier.parseFileOperations(response);
                const fileSystemOperations = this.fileModifier.parseFileSystemOperations(response, message);
                
                if (operations.length > 0) {
                    await this.fileModifier.executeOperations(operations, message);
                }
                
                if (fileSystemOperations.length > 0) {
                    await this.fileModifier.executeFileSystemOperations(fileSystemOperations);
                }
            }
        } catch (error) {
            console.error(chalk.red('✗ Error:'), error.message);
            process.exit(1);
        }
    }
}

module.exports = ChatInterface;
