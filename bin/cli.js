#!/usr/bin/env node

const { Command } = require('commander');
const chalk = require('chalk');
const ChatInterface = require('../src/chat');
const ConfigManager = require('../src/config');
const packageInfo = require('../package.json');

const program = new Command();
const configManager = new ConfigManager();
const chatInterface = new ChatInterface();

// Helper: Prompt for API key on first run if missing (interactive terminals only)
async function ensureApiKeyOrSetup() {
    if (configManager.hasApiKey()) return;
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        console.error(chalk.red('✗ No API key configured.'));
        console.log(chalk.yellow('Please set your Groq API key first:'));
        console.log(chalk.cyan('ai-chat config --key YOUR_API_KEY'));
        console.log(chalk.gray('\nGet your API key from: https://console.groq.com/keys'));
        process.exit(1);
    }

    // Display a minimal banner to guide the user
    console.log(chalk.yellow('First-time setup: enter your Groq API key'));
    console.log(chalk.gray('Get a key at https://console.groq.com/keys\n'));

    const inquirer = require('inquirer');
    const { apiKey } = await inquirer.prompt([
        {
            type: 'password',
            name: 'apiKey',
            message: 'Groq API key:',
            mask: '*',
            validate: (input) => input && input.trim().length > 0 ? true : 'API key is required'
        }
    ]);

    configManager.setApiKey(apiKey);
}

// Main program configuration
program
    .name('ai-chat')
    .description('A command-line AI chatbot powered by Groq')
    .version(packageInfo.version);

// Interactive chat command (default)
program
    .command('chat', { isDefault: true })
    .description('Start an interactive chat session')
    .action(async () => {
        await ensureApiKeyOrSetup();

        await chatInterface.startInteractiveChat();
    });

// Send a single message
program
    .command('ask <message>')
    .description('Send a single message and get a response')
    .action(async (message) => {
        await ensureApiKeyOrSetup();

        await chatInterface.sendSingleMessage(message);
    });

// Analyze current directory
program
    .command('analyze')
    .description('Analyze the current project directory and provide insights')
    .option('-d, --detailed', 'Provide detailed analysis')
    .action(async (options) => {
        await ensureApiKeyOrSetup();

        const FileContextManager = require('../src/fileContext');
        const fileContext = new FileContextManager();
        
        if (!fileContext.hasRelevantFiles()) {
            console.log(chalk.yellow('⚠️  No relevant project files found in current directory.'));
            console.log(chalk.gray('Make sure you\'re in a project directory with code files.'));
            return;
        }

        const analysisPrompt = options.detailed 
            ? `Please provide a comprehensive analysis of this project with the following structure:

**Project Overview:**
- What this project does and its purpose
- Main functionality and features

**Technical Analysis:**
- Programming language(s) and frameworks used
- Dependencies and third-party libraries
- Project structure and organization
- Architecture patterns and design decisions

**Code Quality Assessment:**
- Code organization and maintainability
- Error handling and best practices
- Documentation quality
- Testing coverage (if any)

**Recommendations:**
- Potential improvements
- Security considerations
- Performance optimizations
- Missing features or functionality

Please be specific and provide actionable insights.`
            : `Please analyze this project and provide:

**Summary:** What this project does and its main purpose
**Technologies:** Programming languages, frameworks, and key dependencies
**Structure:** How the code is organized and key components
**Observations:** Notable features, patterns, or potential areas for improvement

Keep it concise but informative.`;
            
        await chatInterface.sendSingleMessage(analysisPrompt);
    });

// Configuration commands
const configCommand = program
    .command('config')
    .description('Manage configuration settings');

configCommand
    .option('-k, --key <apikey>', 'Set Groq API key')
    .option('-m, --model <model>', 'Set the AI model to use (default: openai/gpt-oss-20b)')
    .option('-s, --show', 'Show current configuration')
    .option('-c, --clear', 'Clear all configuration')
    .action((options) => {
        try {
            if (options.key) {
                configManager.setApiKey(options.key);
            }
            
            if (options.model) {
                configManager.setModel(options.model);
            }
            
            if (options.show) {
                configManager.show();
            }
            
            if (options.clear) {
                configManager.clear();
            }
            
            // If no options provided, show help
            if (!options.key && !options.model && !options.show && !options.clear) {
                configCommand.help();
            }
        } catch (error) {
            console.error(chalk.red('✗ Configuration error:'), error.message);
            process.exit(1);
        }
    });

// Setup command for first-time users
program
    .command('setup')
    .description('Interactive setup for first-time users')
    .action(async () => {
        // Display ASCII banner
        const banner = `
 ██████╗ ██╗         ██████╗██╗     ██╗
██╔══██╗██║        ██╔════╝██║     ██║
██████╔╝██║        ██║     ██║     ██║
██╔══██╗██║        ██║     ██║     ██║
██║  ██║██║        ╚██████╗███████╗██║
╚═╝  ╚═╝╚═╝         ╚═════╝╚══════╝╚═╝
`;
        console.log(chalk.cyan(banner));
        console.log(chalk.yellow('         AI Chat CLI - Setup Wizard'));
        console.log(chalk.gray('━'.repeat(50)));
        
        console.log(chalk.green('🚀 Welcome to AI Chat CLI!'));
        console.log(chalk.gray('Let\'s get you set up...\n'));
        
        console.log(chalk.yellow('Step 1: Get your Groq API key'));
        console.log('Visit: https://console.groq.com/keys');
        console.log('Create a new API key for the Groq API\n');
        
        const inquirer = require('inquirer');
        
        try {
            const { apiKey } = await inquirer.prompt([
                {
                    type: 'password',
                    name: 'apiKey',
                    message: 'Enter your Groq API key:',
                    mask: '*',
                    validate: (input) => {
                        if (!input.trim()) {
                            return 'API key is required';
                        }
                        return true;
                    }
                }
            ]);
            
            configManager.setApiKey(apiKey);
            console.log(chalk.green('✓ Setup complete! You can now start chatting:'));
            console.log(chalk.cyan('ai-chat chat    # Start interactive mode'));
            console.log(chalk.cyan('ai-chat ask "Hello, how are you?"    # Send a single message'));
            
        } catch (error) {
            console.error(chalk.red('✗ Setup failed:'), error.message);
            process.exit(1);
        }
    });

// Help command enhancement
program.on('--help', () => {
    console.log('');
    console.log(chalk.yellow('Examples:'));
    console.log('  ai-chat setup                           # First-time setup');
    console.log('  ai-chat config --key YOUR_API_KEY       # Set API key');
    console.log('  ai-chat config --show                   # Show current config');
    console.log('  ai-chat chat                            # Start interactive chat');
    console.log('  ai-chat ask "What is artificial intelligence?" # Send single message');
    console.log('  ai-chat analyze                         # Analyze current project');
    console.log('  ai-chat analyze --detailed              # Detailed project analysis');
    console.log('');
    console.log(chalk.blue('Get your Groq API key from:'));
    console.log('https://console.groq.com/keys');
});

// Error handling for unknown commands
program.on('command:*', () => {
    console.error(chalk.red('✗ Invalid command:'), program.args.join(' '));
    console.log('See --help for available commands');
    process.exit(1);
});

// Handle process interruption gracefully
process.on('SIGINT', () => {
    console.log(chalk.yellow('\n👋 Goodbye!'));
    process.exit(0);
});

process.on('SIGTERM', () => {
    console.log(chalk.yellow('\n👋 Goodbye!'));
    process.exit(0);
});

// Parse command line arguments
program.parse(process.argv);
