const vscode = require('vscode');
const { GoogleGenerativeAI } = require("@google/generative-ai");
const path = require('path');

/**
 * @param {vscode.ExtensionContext} context
 */
async function activate(context) {
    console.log('AI Fixer is active!');

    let disposable = vscode.commands.registerCommand('ai-code-reviewer.reviewFolder', async function () {
        
        // --- 1. SECURE API KEY ---
        let apiKey = await context.secrets.get("GEMINI_API_KEY");
        if (!apiKey) {
            apiKey = await vscode.window.showInputBox({
                prompt: "Enter your Google Gemini API Key",
                password: true,
                ignoreFocusOut: true
            });
            if (!apiKey) return;
            await context.secrets.store("GEMINI_API_KEY", apiKey);
        }

        // --- 2. SETUP AI (Fixed Model Name) ---
        const ai = new GoogleGenerativeAI(apiKey);
        // Using "gemini-1.5-flash" which is stable and fast for fixes
        const model = ai.getGenerativeModel({ model: "gemini-2.5-flash" });

        // --- 3. GET FILES ---
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders) {
            vscode.window.showErrorMessage("Open a folder first.");
            return;
        }

        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: "AI Fixer: Scanning...",
            cancellable: true
        }, async (progress, token) => {

            try {
                const files = await vscode.workspace.findFiles(
                    '**/*.{js,ts,html,css}',
                    '**/{node_modules,dist,build,.git}/**'
                );

                const outputChannel = vscode.window.createOutputChannel("AI Fixer Logs");
                outputChannel.show();

                for (const fileUri of files) {
                    if (token.isCancellationRequested) break;
                    
                    const fileName = path.basename(fileUri.fsPath);
                    progress.report({ message: `Checking ${fileName}...` });

                    // Read File
                    const fileData = await vscode.workspace.fs.readFile(fileUri);
                    const originalCode = new TextDecoder().decode(fileData);

                    if (originalCode.length > 30000 || originalCode.trim().length === 0) continue;

                    // --- 4. GENERATE FIX ---
                    const prompt = `
                        You are an expert developer. 
                        I will give you a file. If it has bugs, security risks, or bad practices, FIX THEM.
                        
                        Rules:
                        1. Output ONLY the full fixed code. 
                        2. Do NOT add markdown backticks (like \`\`\`js).
                        3. Do NOT add explanations or text. Just the code.
                        4. If the code is already perfect, output the exact original code.

                        File: ${fileName}
                        Code:
                        ${originalCode}
                    `;

                    try {
                        const result = await model.generateContent(prompt);
                        let fixedCode = result.response.text();

                        // CLEANUP: Remove markdown backticks if AI adds them
                        fixedCode = fixedCode.replace(/^```[a-z]*\n/i, '').replace(/```$/, '');
                        
                        // Check if AI actually changed anything
                        if (fixedCode.trim() === originalCode.trim()) {
                            outputChannel.appendLine(`✅ ${fileName} is clean.`);
                            continue; 
                        }

                        // --- 5. INTERACTIVE POPUP ---
                        // We found issues! Ask the user.
                        const userChoice = await vscode.window.showInformationMessage(
                            `⚠️ Issues found in ${fileName}. Apply AI Fix?`,
                            "Yes, Fix it",
                            "No, Skip"
                        );

                        if (userChoice === "Yes, Fix it") {
                            const enc = new TextEncoder();
                            await vscode.workspace.fs.writeFile(fileUri, enc.encode(fixedCode));
                            vscode.window.showInformationMessage(`Fixed ${fileName}!`);
                            outputChannel.appendLine(`🛠️ Fixed: ${fileName}`);
                        } else {
                            outputChannel.appendLine(`Skipped: ${fileName}`);
                        }

                    } catch (err) {
                        outputChannel.appendLine(`Error on ${fileName}: ${err.message}`);
                    }
                }
            } catch (err) {
                vscode.window.showErrorMessage("Error: " + err.message);
            }
        });
    });

    context.subscriptions.push(disposable);
}

function deactivate() {}

module.exports = { activate, deactivate };