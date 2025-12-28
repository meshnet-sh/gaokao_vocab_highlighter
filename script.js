(function () {
    // --- Data Management ---
    // Pure in-memory state.

    let vocabData = {}; // { "rootword": { learned: boolean, source: int } }

    // Static mapped data
    let wordValues = {};
    let variationMap = {};

    // Dirty flag
    let unsavedChanges = false;

    function parseCSV(csvContent, isFullImport = false) {
        const lines = csvContent.split('\n');

        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;

            const parts = line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/);
            if (parts.length < 2) continue;

            let root = parts[0].trim().toLowerCase();
            let meaning = parts[1].replace(/^"|"$/g, '').trim();

            const rawCols = [
                parts[2] ? parts[2].trim() : '',
                parts[3] ? parts[3].trim() : '',
                parts[4] ? parts[4].trim() : '',
                parts[5] ? parts[5].trim() : ''
            ];

            let variations = [root];
            rawCols.forEach(col => {
                if (col && col !== '-') {
                    col.split('/').forEach(v => {
                        let cleanV = v.trim().toLowerCase();
                        if (cleanV && cleanV !== '-') {
                            variations.push(cleanV);
                        }
                    });
                }
            });

            variations = [...new Set(variations)];

            wordValues[root] = {
                meaning: meaning,
                variations: variations,
                rawCols: rawCols
            };

            variations.forEach(v => {
                variationMap[v] = root;
            });

            if (isFullImport && parts.length >= 7) {
                const learned = parts[6].toLowerCase() === 'true';
                const source = parts[7] ? parseInt(parts[7].replace(/^"|"$/g, '')) : 1;
                vocabData[root] = { learned: learned, source: source };
            }
        }
    }

    function initData() {
        console.log("Initializing in-memory session. Loading default dictionary...");
        if (window.GAOKAO_CSV_CONTENT) {
            parseCSV(window.GAOKAO_CSV_CONTENT, false);
        }
        unsavedChanges = false;
    }

    function getWordStatus(word) {
        const root = variationMap[word] || word;
        if (vocabData[root]) {
            return vocabData[root];
        }
        if (wordValues[root]) {
            return { learned: false, source: 1 };
        }
        return null;
    }

    function setWordStatus(word, learned, source = null) {
        const root = variationMap[word] || word;
        let currentStatus = vocabData[root] || { learned: false, source: source || 1 };
        currentStatus.learned = learned;
        if (source) currentStatus.source = source;
        vocabData[root] = currentStatus;

        unsavedChanges = true; // Mark as dirty
    }

    // --- DOM Elements ---
    const inputText = document.getElementById('inputText');
    const outputText = document.getElementById('outputText');
    const highlightBtn = document.getElementById('highlightBtn');
    const highlightMode = document.getElementById('highlightMode');
    const clearBtn = document.getElementById('clearBtn');
    const makeSentenceBtn = document.getElementById('makeSentenceBtn');
    const stats = document.getElementById('stats');

    const toggleManageBtn = document.getElementById('toggleManageBtn');
    const manageContent = document.getElementById('manageContent');
    const vocabList = document.getElementById('vocabList');
    const newWordInput = document.getElementById('newWordInput');
    const addWordBtn = document.getElementById('addWordBtn');
    const searchVocabInput = document.getElementById('searchVocabInput');
    // const searchBtn = document.getElementById('searchBtn'); // Removed
    const vocabTotalCount = document.getElementById('vocabTotalCount');
    const azBar = document.getElementById('azBar');
    const azStats = document.getElementById('azStats');

    // CSV Elements
    const exportCsvBtn = document.getElementById('exportCsvBtn');
    const importCsvBtn = document.getElementById('importCsvBtn');
    const resetVocabBtn = document.getElementById('resetVocabBtn');
    const csvFileInput = document.getElementById('csvFileInput');

    // Modal Elements
    const addWordModal = document.getElementById('addWordModal');
    const modalWordDisplay = document.getElementById('modalWordDisplay');
    const modalLearnedBtn = document.getElementById('modalLearnedBtn');
    const modalUnknownBtn = document.getElementById('modalUnknownBtn');
    const modalSearchBtn = document.getElementById('modalSearchBtn');
    const modalCancelBtn = document.getElementById('modalCancelBtn');

    // Context Menu for Existing Words
    const wordContextModal = document.getElementById('wordContextModal');
    const contextWordDisplay = document.getElementById('contextWordDisplay');
    const contextSearchBtn = document.getElementById('contextSearchBtn');
    const contextCancelBtn = document.getElementById('contextCancelBtn');
    let contextPendingWord = '';
    let allSortedWords = [];

    // --- Main Logic ---

    initData();
    updateSortedList();
    updateTotalCount();

    highlightBtn.addEventListener('click', () => {
        const text = inputText.value.trim();
        if (!text) {
            outputText.innerHTML = '<div class="placeholder">Please enter some text first.</div>';
            return;
        }

        // UX: Shrink input area to focus on results
        inputText.classList.add('shrunk');

        processText(text);

        // Smooth scroll to results
        setTimeout(() => {
            const yOffset = -20; // small offset for header
            const y = outputText.getBoundingClientRect().top + window.pageYOffset + yOffset;
            window.scrollTo({ top: y, behavior: 'smooth' });
        }, 100);
    });

    clearBtn.addEventListener('click', () => {
        inputText.value = '';
        outputText.innerHTML = '<div class="placeholder">Highlighted text will appear here.</div>';
        stats.textContent = 'Words found: 0';

        // Restore input size
        inputText.classList.remove('shrunk');
    });

    // --- AI Sentence Generation & Configuration ---

    // Elements
    const aiConfigBtn = document.getElementById('aiConfigBtn');
    const aiConfigModal = document.getElementById('aiConfigModal');
    const aiAnalysisDisplay = document.getElementById('aiAnalysisDisplay');
    const saveAiConfigBtn = document.getElementById('saveAiConfigBtn');
    const cancelAiConfigBtn = document.getElementById('cancelAiConfigBtn');

    // New Elements for Enhanced Display
    const mainTargetWords = document.getElementById('mainTargetWords');
    const mainTtsBtn = document.getElementById('mainTtsBtn');
    let currentTtsText = "";

    function playTTS(text) {
        if (!text) return;
        // Cancel any current speaking
        window.speechSynthesis.cancel();

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'en-US'; // Default to US English
        utterance.rate = 1.0;

        // Simple error handling
        utterance.onerror = (e) => console.error('TTS Error:', e);

        window.speechSynthesis.speak(utterance);
    }

    if (mainTtsBtn) {
        mainTtsBtn.addEventListener('click', () => {
            playTTS(currentTtsText);
        });
    }

    // Default Settings
    let aiSettings = {
        style: '',
        count: 5,
        structure: 'sentence', // 'sentence' or 'paragraph'
        translate: true,
        grammar: false,
        image: false
    };

    function loadAiSettings() {
        const saved = localStorage.getItem('ai_settings');
        if (saved) {
            try {
                aiSettings = { ...aiSettings, ...JSON.parse(saved) };
            } catch (e) { console.error('Error parsing saved settings', e); }
        }
        // Sync UI
        document.getElementById('aiStyle').value = aiSettings.style;
        document.getElementById('aiWordCount').value = aiSettings.count;
        document.getElementById('aiStructure').value = aiSettings.structure;
        document.getElementById('aiTranslate').checked = aiSettings.translate;
        document.getElementById('aiGrammar').checked = aiSettings.grammar;
        document.getElementById('aiImage').checked = aiSettings.image || false;
    }

    function saveAiSettings() {
        aiSettings.style = document.getElementById('aiStyle').value.trim();
        aiSettings.count = parseInt(document.getElementById('aiWordCount').value) || 5;
        aiSettings.structure = document.getElementById('aiStructure').value;
        aiSettings.translate = document.getElementById('aiTranslate').checked;
        aiSettings.grammar = document.getElementById('aiGrammar').checked;
        aiSettings.image = document.getElementById('aiImage').checked;

        localStorage.setItem('ai_settings', JSON.stringify(aiSettings));
        aiConfigModal.classList.add('hidden');
    }

    // Wiring
    loadAiSettings();

    if (aiConfigBtn) {
        aiConfigBtn.addEventListener('click', () => {
            loadAiSettings(); // Refresh UI
            aiConfigModal.classList.remove('hidden');
        });
    }

    if (saveAiConfigBtn) saveAiConfigBtn.addEventListener('click', saveAiSettings);
    if (cancelAiConfigBtn) cancelAiConfigBtn.addEventListener('click', () => aiConfigModal.classList.add('hidden'));

    const checkModelsBtn = document.getElementById('checkModelsBtn');
    const modelListDisplay = document.getElementById('modelListDisplay');

    if (checkModelsBtn) {
        checkModelsBtn.addEventListener('click', async () => {
            const apiKey = localStorage.getItem('gemini_api_key');
            if (!apiKey) {
                alert("Please perform a 'Make Sentence' action first to save your API Key, or ensure it's set.");
                return;
            }

            modelListDisplay.style.display = 'block';
            modelListDisplay.textContent = "Fetching capabilities...";

            try {
                const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
                if (!response.ok) throw new Error(response.statusText);
                const data = await response.json();

                if (data.models) {
                    // Filter for likely image or generate content models
                    const names = data.models.map(m => m.name.replace('models/', '')).join('\n');
                    modelListDisplay.innerText = "Available Models:\n" + names;
                    console.log("Available Models:", data.models);
                } else {
                    modelListDisplay.textContent = "No models found in response.";
                }
            } catch (e) {
                modelListDisplay.textContent = "Error listing models: " + e.message;
            }
        });
    }

    makeSentenceBtn.addEventListener('click', async () => {
        inputText.classList.remove('shrunk');

        const unknownWords = getRandomUnknownWords(aiSettings.count);
        if (unknownWords.length === 0) {
            alert("No unknown words found! You've learned everything (or list is empty).");
            return;
        }

        let apiKey = localStorage.getItem('gemini_api_key');
        if (!apiKey) {
            apiKey = prompt("Please enter your Gemini API Key (it will be saved locally):", "AIzaSyDvqLpuGusHQVyxI3LBWRgbIZrbPkWVN1s");
            if (apiKey) {
                localStorage.setItem('gemini_api_key', apiKey.trim());
            } else {
                // Mock behavior if user cancels
                inputText.value = `[Demo] The student was dubious about the efficacy of the new curriculum, but the chaotic implementation made it hard to glean any tangible results. (Words: ${unknownWords.join(', ')})`;
                processText(inputText.value);
                return;
            }
        }

        makeSentenceBtn.disabled = true;
        makeSentenceBtn.textContent = "Generating...";

        // Show selected words preview in input box
        const previewList = unknownWords.map((w, i) => {
            const val = wordValues[w] || {};
            // Try to find POS if possible, otherwise just definition
            // Usually definition is "n. something"
            return `${i + 1}. ${w}: ${val.meaning || 'Unknown'}`;
        }).join('\n');

        inputText.value = `Selected Words:\n${previewList}\n\nGenerating sentence...`;

        outputText.innerHTML = '<div class="placeholder">Asking AI to generate text...</div>';

        // Output UI Reset
        if (mainTargetWords) {
            mainTargetWords.innerHTML = '';
            mainTargetWords.classList.add('hidden');
        }
        if (mainTtsBtn) mainTtsBtn.classList.add('hidden');
        aiAnalysisDisplay.classList.add('hidden');
        aiAnalysisDisplay.innerHTML = '';

        try {
            const [data] = await Promise.all([
                generateSentenceWithAI(unknownWords, apiKey, aiSettings),
                new Promise(resolve => setTimeout(resolve, 9000))
            ]);

            // 1. Main Text
            if (data.text) {
                inputText.value = data.text;
                processText(data.text);

                // Store for TTS
                currentTtsText = data.text;
                if (mainTtsBtn) mainTtsBtn.classList.remove('hidden');

                // Populate Main Target Words Bar
                if (mainTargetWords && unknownWords.length > 0) {
                    mainTargetWords.innerHTML = `<strong style="margin-right:8px; color:#cbd5e1;">Target Words:</strong> ` +
                        unknownWords.map(w => {
                            const val = wordValues[w] || {};
                            return `<span class="target-badge" title="${val.meaning}">${w}</span>`;
                        }).join('');
                    mainTargetWords.classList.remove('hidden');
                }
            }

            // 2. Extra Content (Translation / Analysis)
            let extraHtml = '';

            // 3. Image Generation (Auto if enabled)
            if (aiSettings.image) {
                // We add a placeholder first
                extraHtml += `<div id="aiImageContainer" style="margin-bottom:15px; text-align:center;">
                    <div class="placeholder" style="padding:20px;">Generating Image (Imagen 3)...</div>
                </div>`;

                // Trigger async generation but don't block display of text
                let imgPrompt = `Illustration of: "${data.text}".\n\nDesign command: Embed the following words as text labels within the image, positioned near the objects or concepts they represent: ${unknownWords.join(', ')}. Ensure the text is clear and integrated into the scene.`;

                generateImageWithAI(imgPrompt, apiKey).then(imgBase64 => {
                    const container = document.getElementById('aiImageContainer');
                    if (container) {
                        if (imgBase64) {
                            container.innerHTML = `<img src="data:image/jpeg;base64,${imgBase64}" style="max-width:100%; border-radius:8px; box-shadow:0 4px 6px rgba(0,0,0,0.1);">`;
                        } else {
                            container.innerHTML = `<div style="color:#ef4444; font-size:0.9em;">Image generation failed (or no data).</div>`;
                        }
                    }
                }).catch(err => {
                    console.error("Image Gen Error", err);
                    const container = document.getElementById('aiImageContainer');
                    if (container) {
                        container.innerHTML = `<div style="color:#ef4444; font-size:0.9em;">Image Error: ${err.message}</div>`;
                    }
                });
            }

            // Display Used Target Words IN ANALYSIS is redundant if we show it on top, but maybe keep it?
            // User asked for it "also" where translation is. So we keep it or adapt?
            // "1) 结果分析界面也标明... 就像在翻译界面那里一样" implies it was ONLY in translation.
            // So now it is in BOTH. That's fine.

            if (data.translation) {
                extraHtml += `<div style="display:flex; justify-content:space-between; align-items:center;">
                                <h4>Translation</h4>
                                <button onclick="window.playTTS('${escapeHtml(currentTtsText.replace(/'/g, "\\'"))}')" class="icon-btn" style="width:28px; height:28px; font-size:1rem;" title="Play Original English">🔊</button>
                              </div>
                              <p>${safeTextToHtml(data.translation)}</p>`;
            }
            if (data.analysis) {
                // Determine if analysis is a string or object
                extraHtml += `<h4>Analysis</h4><div style="line-height:1.6; color:#cbd5e1;">${safeTextToHtml(data.analysis)}</div>`;
            }

            if (extraHtml) {
                aiAnalysisDisplay.innerHTML = extraHtml;
                aiAnalysisDisplay.classList.remove('hidden');
            }

        } catch (err) {
            console.error("AI Error:", err);
            // If it's a fetch error or 400+, likely bad key or quota.
            // Reset key so user can try again next time.
            localStorage.removeItem('gemini_api_key');

            alert(`Failed: ${err.message}.\n\nI have reset your saved API Key. Please try clicking the button again to re-enter it.`);
            outputText.innerHTML = `<div class="placeholder" style="color: #ef4444;">Error: ${err.message}<br>API Key has been reset. Retry?</div>`;
        } finally {
            makeSentenceBtn.disabled = false;
            makeSentenceBtn.textContent = "Make Sentence";
        }
    });

    // Expose TTS for inline HTML onclick
    window.playTTS = playTTS;

    // Helper to safely format AI text (string or object) to HTML
    function safeTextToHtml(content) {
        if (!content) return '';

        let textStr = '';
        if (typeof content === 'string') {
            textStr = content;
        } else if (typeof content === 'object') {
            // If AI returned an object, try to list its values or stringify
            try {
                // Prefer clean join of values if it looks like a flat structure
                if (Array.isArray(content)) {
                    textStr = content.map(c => {
                        if (typeof c === 'object' && c !== null) return JSON.stringify(c);
                        return String(c);
                    }).join('\n');
                } else {
                    // Let's format it as Key: Value with bullets
                    let parts = [];
                    for (let key in content) {
                        // Capitalize key
                        let niceKey = key.charAt(0).toUpperCase() + key.slice(1);
                        let val = content[key];
                        let valStr = '';

                        if (typeof val === 'object' && val !== null) {
                            // Handle nested objects (like Vocabulary list)
                            if (Array.isArray(val)) {
                                valStr = val.join(', ');
                            } else {
                                // Assume it's a map of definitions or similar
                                let subParts = [];
                                for (let subKey in val) {
                                    subParts.push(`${subKey}: ${val[subKey]}`);
                                }
                                // If we have sub-parts, formatting them nicely
                                if (subParts.length > 0) {
                                    // Use a newline and indentation style for readability
                                    valStr = '\n    - ' + subParts.join('\n    - ');
                                } else {
                                    valStr = JSON.stringify(val);
                                }
                            }
                        } else {
                            valStr = String(val);
                        }
                        parts.push(`• **${niceKey}**: ${valStr}`);
                    }
                    if (parts.length > 0) textStr = parts.join('\n');
                    else textStr = JSON.stringify(content);
                }
            } catch (e) {
                textStr = String(content);
            }
        } else {
            textStr = String(content);
        }

        // Apply HTML escaping and formatting
        return escapeHtml(textStr)
            .replace(/\n/g, '<br>')
            .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>'); // minimal markdown bold support
    }

    function getRandomUnknownWords(count) {
        // Filter for unknown or unlearned words
        const candidates = allSortedWords.filter(w => {
            const status = getWordStatus(w);
            return !status || !status.learned;
        });

        const selected = [];
        if (candidates.length <= count) return candidates;

        // Random pick
        const indices = new Set();
        while (indices.size < count) {
            indices.add(Math.floor(Math.random() * candidates.length));
        }
        indices.forEach(i => selected.push(candidates[i]));
        return selected;
    }

    async function generateSentenceWithAI(words, apiKey, settings) {
        // Construct Prompt based on settings
        let instruction = `Create a ${settings.structure === 'paragraph' ? 'short paragraph' : 'single natural sentence'} using ALL of these words: ${words.join(', ')}.`;

        // Purpose refinement
        instruction += ` The primary goal is to help a high school student MEMORIZE these words. The context should be distinct and memorable.`;

        if (settings.style) {
            instruction += ` The style/tone should be: "${settings.style}".`;
        } else {
            instruction += ` The style should be suitable for a high school English learner.`;
        }

        instruction += `\n\nReturn the result purely as a VALID JSON object with the following keys:\n`;
        instruction += `- "text": The generated english text.\n`;

        if (settings.translate) {
            instruction += `- "translation": A natural Chinese translation.\n`;
        }
        if (settings.grammar) {
            instruction += `- "analysis": A detailed analysis in CHINESE (中文). MUST include: 1) Structure: Simple and clear syntax explanation. 2) Vocabulary: For EACH target word, explain its meaning in this context AND provide a brief expansion (other meanings/usage).\n`;
        }

        instruction += `\nEnsure the JSON is valid and minified or clean. Do not wrap in markdown code blocks.`;

        // List of models to try (prioritizing exp/lite to avoid standard quota limits)
        const models = [
            'gemini-exp-1206',
            'gemini-2.0-flash-exp',
            'gemini-2.5-flash-lite-preview-09-2025',
            'gemini-2.0-flash-lite-preview-02-05',
            'gemini-2.5-flash', // Fallback to standard
            'gemini-2.0-flash'
        ];

        let errors = [];

        for (const model of models) {
            try {
                console.log(`Attempting to generate with model: ${model}`);
                const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: [{ parts: [{ text: instruction }] }]
                    })
                });

                if (!response.ok) {
                    let errorMsg = `HTTP ${response.status}`;
                    try {
                        const errData = await response.json();
                        if (errData.error && errData.error.message) errorMsg += `: ${errData.error.message}`;
                    } catch (e) { }
                    throw new Error(errorMsg);
                }

                const data = await response.json();
                if (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts[0]) {
                    let rawText = data.candidates[0].content.parts[0].text.trim();
                    console.log("AI Raw Output:", rawText);

                    try {
                        const parsed = JSON.parse(rawText);
                        return parsed;
                    } catch (e1) {
                        try {
                            const jsonMatch = rawText.match(/\{[\s\S]*\}/);
                            if (jsonMatch) {
                                return JSON.parse(jsonMatch[0]);
                            }
                            throw new Error("No JSON object found");
                        } catch (e2) {
                            throw new Error("Invalid JSON response");
                        }
                    }
                } else {
                    throw new Error("Invalid response structure");
                }

            } catch (err) {
                console.warn(`Model ${model} failed:`, err);
                errors.push(`${model}: ${err.message}`);
            }
        }

        // Diagnostic: Try to list available models to help debug
        let availableModelsMsg = "Could not list models.";
        try {
            console.log("Attempting to list available models...");
            const listResp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
            if (listResp.ok) {
                const listData = await listResp.json();
                if (listData.models) {
                    const modelNames = listData.models.map(m => m.name.replace('models/', '')).join(', ');
                    availableModelsMsg = `Available Models: ${modelNames}`;
                }
            } else {
                availableModelsMsg = `ListModels failed: HTTP ${listResp.status}`;
            }
        } catch (e) {
            availableModelsMsg = `ListModels error: ${e.message}`;
        }

        throw new Error(`All models failed.\n${availableModelsMsg}\n\nDetails:\n${errors.join('\n')}`);
    }

    async function generateImageWithAI(prompt, apiKey) {
        // List of models to try, based on user's available capabilities
        // Prioritizing Imagen 4.0 as seen in user's list
        const imageModels = [
            'imagen-4.0-generate-001',
            'imagen-4.0-fast-generate-001',
            'imagen-4.0-generate-preview-06-06',
            'imagen-3.0-generate-001' // Keep as legacy fallback
        ];

        let lastError = null;

        for (const model of imageModels) {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:predict?key=${apiKey}`;
            console.log(`Trying image model: ${model}`); // Debug log

            try {
                const response = await fetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        instances: [
                            { prompt: prompt }
                        ],
                        parameters: {
                            sampleCount: 1,
                            aspectRatio: "16:9"
                        }
                    })
                });

                if (!response.ok) {
                    const errText = await response.text();
                    console.warn(`Model ${model} failed: ${response.status} - ${errText}`);
                    // If 404, we continue to next model. If 403 (quota/key), might be fatal but let's try others.
                    lastError = new Error(`Model ${model} (${response.status}): ${errText}`);
                    continue;
                }

                const data = await response.json();

                // Check for valid response structure
                if (data.predictions && data.predictions.length > 0) {
                    const prediction = data.predictions[0];
                    if (prediction.bytesBase64Encoded) {
                        return prediction.bytesBase64Encoded;
                    }
                    if (prediction.mimeType && prediction.bytesBase64Encoded) {
                        return prediction.bytesBase64Encoded;
                    }
                }
                // If we got a 200 but no image, maybe format is different?
                console.warn(`Model ${model} returned 200 but no image data found in standard paths.`);

            } catch (error) {
                console.error(`Error with ${model}:`, error);
                lastError = error;
            }
        }

        // If we get here, all models failed
        if (lastError) throw lastError;
        throw new Error("All image models failed to return data.");
    }

    // --- CSV Handlers ---

    exportCsvBtn.addEventListener('click', () => {
        const allRoots = new Set([...Object.keys(wordValues), ...Object.keys(vocabData)]);
        const sortedWords = Array.from(allRoots).sort();

        let csvContent = "Word,Meaning,Plural,Present_Participle,Past_Tense,Past_Participle,Learned,Source\n";

        sortedWords.forEach(word => {
            const status = getWordStatus(word) || { learned: false, source: 1 };
            const dictInfo = wordValues[word];

            const meaning = dictInfo ? `"${dictInfo.meaning}"` : "";
            const rawCols = dictInfo ? dictInfo.rawCols : ["", "", "", ""];

            const line = [
                word,
                meaning,
                rawCols[0] || "-",
                rawCols[1] || "-",
                rawCols[2] || "-",
                rawCols[3] || "-",
                status.learned,
                status.source
            ].join(",");

            csvContent += line + "\n";
        });

        const blob = new Blob(["\uFEFF" + csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.setAttribute("href", url);
        link.setAttribute("download", `单词表export_${getFormattedDateTime()}.csv`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        unsavedChanges = false; // Reset dirty flag
    });

    importCsvBtn.addEventListener('click', () => {
        if (confirm("Importing will replace the currrent session's vocabulary. All unsaved progress will be lost.")) {
            csvFileInput.click();
        }
    });

    resetVocabBtn.addEventListener('click', () => {
        if (confirm('Reset to default? This clears all current session changes.')) {
            // Re-init logic
            vocabData = {};
            wordValues = {};
            variationMap = {};
            initData(); // Re-parsing default

            updateSortedList();
            renderVocabList();
            updateTotalCount();
            alert('Reset complete.');
        }
    });

    csvFileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            const content = event.target.result;

            // 1. Clear Memory
            vocabData = {};
            wordValues = {};
            variationMap = {};

            // 2. Parse New Content (Populates everything in-memory)
            try {
                parseCSV(content, true);

                updateSortedList();
                renderVocabList();
                updateTotalCount();
                unsavedChanges = false; // Reset dirty flag on import
                alert(`Successfully imported vocabulary (${Object.keys(wordValues).length} words).`);
            } catch (err) {
                alert("Error parsing CSV: " + err.message);
            }
        };
        reader.readAsText(file);
        csvFileInput.value = '';
    });

    // --- Interactive Output Area ---

    outputText.addEventListener('click', (e) => {
        const target = e.target;
        if (target.classList.contains('highlight')) {
            const word = target.textContent.toLowerCase();
            const root = variationMap[word] || word;

            const status = getWordStatus(root);
            if (status) {
                setWordStatus(root, !status.learned, status.source);

                // UX Improvement: If filter is active (e.g. Unknown Only), the word would disappear.
                // Switch to 'all' so user sees the status change (Red -> Green).
                if (highlightMode.value !== 'all') {
                    highlightMode.value = 'all';
                }

                // Full re-analysis
                processText(inputText.value.trim());

                // Sync with manage list if visible
                if (!manageContent.classList.contains('hidden')) {
                    renderVocabList(searchVocabInput.value.trim().toLowerCase());
                }
            }
        }
    });

    outputText.addEventListener('contextmenu', (e) => {
        const target = e.target;
        if (target.classList.contains('potential-add')) {
            e.preventDefault();
            const word = target.textContent.trim().toLowerCase();
            showAddWordModal(word);
        } else if (target.classList.contains('highlight')) {
            e.preventDefault();
            const word = target.textContent.trim().toLowerCase();
            showWordContextModal(word);
        }
    });

    function showWordContextModal(word) {
        contextPendingWord = word;
        contextWordDisplay.textContent = `Actions for "${word}"`;
        wordContextModal.classList.remove('hidden');
    }

    function showAddWordModal(word) {
        pendingWord = word;
        modalWordDisplay.textContent = `Actions for "${word}"`;
        addWordModal.classList.remove('hidden');
    }

    modalLearnedBtn.addEventListener('click', () => {
        finalizeWordAddition(true);
    });

    modalUnknownBtn.addEventListener('click', () => {
        finalizeWordAddition(false);
    });

    if (modalSearchBtn) {
        modalSearchBtn.addEventListener('click', () => {
            if (pendingWord) {
                // Prefer root word if known
                const root = variationMap[pendingWord] || pendingWord;
                window.open(`https://www.youdao.com/w/${encodeURIComponent(root)}`, '_blank');
            }
        });
    }

    modalCancelBtn.addEventListener('click', () => {
        addWordModal.classList.add('hidden');
        pendingWord = '';
    });

    // Existing Word Context Menu Handlers
    contextSearchBtn.addEventListener('click', () => {
        if (contextPendingWord) {
            // Prefer root word if known
            const root = variationMap[contextPendingWord] || contextPendingWord;
            window.open(`https://www.youdao.com/w/${encodeURIComponent(root)}`, '_blank');
        }
        wordContextModal.classList.add('hidden');
    });

    contextCancelBtn.addEventListener('click', () => {
        wordContextModal.classList.add('hidden');
    });

    function finalizeWordAddition(learned) {
        if (pendingWord) {
            setWordStatus(pendingWord, learned, 2);
            processText(inputText.value.trim());
            updateSortedList();
            renderVocabList(searchVocabInput.value.trim().toLowerCase());
            updateTotalCount();
        }
        addWordModal.classList.add('hidden');
        pendingWord = '';
    }

    toggleManageBtn.addEventListener('click', () => {
        manageContent.classList.toggle('hidden');
        toggleManageBtn.textContent = manageContent.classList.contains('hidden') ? 'Show List' : 'Hide List';
        if (!manageContent.classList.contains('hidden')) {
            renderVocabList();
        }
    });

    addWordBtn.addEventListener('click', () => {
        const word = newWordInput.value.trim().toLowerCase();
        if (word) {
            setWordStatus(word, false, 2);
            newWordInput.value = '';
            updateSortedList();
            renderVocabList();
            updateTotalCount();
        }
    });

    searchVocabInput.addEventListener('input', () => {
        // Clearing logic in renderVocabList or handled here?
        // Better to handle state updates here
        if (searchVocabInput.value.trim().length > 0) {
            currentAzFilter = null;
            document.querySelectorAll('.az-link').forEach(el => el.classList.remove('active'));
            // Set ALL as active if search is happening? Or nothing. Nothing is fine.
        }
        renderVocabList(searchVocabInput.value.trim().toLowerCase());
    });

    // Enter key support for Add Word
    newWordInput.addEventListener('keyup', (e) => {
        if (e.key === 'Enter') {
            addWordBtn.click();
        }
    });

    // Search is handled by input event now
    /*
    if (searchBtn) {
        searchBtn.addEventListener('click', () => {
            renderVocabList(searchVocabInput.value.trim().toLowerCase());
        });
    }
    */

    function processText(text) {
        let processedHtml = text.replace(/[\w']+|[^\w\s]+|\s+/g, (match) => {
            if (/^[\w']+$/.test(match)) {
                const lowerPart = match.toLowerCase();
                const root = variationMap[lowerPart] || lowerPart;
                const status = getWordStatus(root);

                if (status) {
                    const mode = highlightMode.value;
                    let shouldHighlight = false;
                    if (mode === 'all') shouldHighlight = true;
                    else if (mode === 'unknown' && !status.learned) shouldHighlight = true;
                    else if (mode === 'learned' && status.learned) shouldHighlight = true;

                    if (shouldHighlight) {
                        const statusClass = status.learned ? 'learned' : 'unknown';
                        const statusText = status.learned ? 'Learned' : 'Unknown';
                        const meaning = wordValues[root] ? wordValues[root].meaning : 'Manual Entry';

                        return `<span class="highlight ${statusClass}" data-status="${statusText}" title="${root} | ${meaning}">${match}</span>`;
                    }
                } else {
                    return `<span class="potential-add" title="Right click for more">${match}</span>`;
                }
            }
            return escapeHtml(match);
        });

        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = processedHtml;
        const count = tempDiv.querySelectorAll('.highlight').length;
        outputText.innerHTML = processedHtml;
        stats.textContent = `Words highlighted: ${count}`;
    }

    function updateTotalCount() {
        const count = allSortedWords.length;
        vocabTotalCount.textContent = `(Total: ${count})`;
    }

    function updateSortedList() {
        const allKeySet = new Set(Object.keys(wordValues));
        Object.keys(vocabData).forEach(k => {
            if (vocabData[k].source === 2) allKeySet.add(k);
        });
        allSortedWords = Array.from(allKeySet).sort();
    }

    // --- A-Z Bar logic ---
    let currentAzFilter = null; // 'a', 'b', ... or null

    function getStatsForPrefix(prefix) {
        let total = 0;
        let learned = 0;

        // Optimize: we use allSortedWords which is our source
        for (const w of allSortedWords) {
            if (!prefix || (prefix !== 'ALL' && w.startsWith(prefix))) {
                total++;
                const status = getWordStatus(w);
                if (status && status.learned) {
                    learned++;
                }
            }
        }
        return { total, learned, unknown: total - learned };
    }

    function populateAzBar() {
        // preserve active selection if re-rendering
        const alphabets = ['ALL', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')];
        azBar.innerHTML = '';

        alphabets.forEach(char => {
            const span = document.createElement('span');
            span.textContent = char;
            span.className = 'az-link';

            // Check completion status (only for letters)
            if (char !== 'ALL') {
                const s = getStatsForPrefix(char.toLowerCase());
                if (s.total > 0 && s.unknown === 0) {
                    span.classList.add('completed');
                }
            } else {
                // Should we show completion for ALL? Only if literally 100% finished.
                const s = getStatsForPrefix(null);
                if (s.total > 0 && s.unknown === 0) {
                    span.classList.add('completed');
                }
            }

            if ((char === 'ALL' && currentAzFilter === null) ||
                (currentAzFilter && char.toLowerCase() === currentAzFilter)) {
                span.classList.add('active');
            }

            span.addEventListener('click', () => {
                // Clear active class
                document.querySelectorAll('.az-link').forEach(el => el.classList.remove('active'));
                span.classList.add('active');

                if (char === 'ALL') {
                    currentAzFilter = null;
                    searchVocabInput.value = '';
                } else {
                    currentAzFilter = char.toLowerCase();
                    searchVocabInput.value = '';
                }
                renderVocabList();
            });
            azBar.appendChild(span);
        });

        updateAzStatsDisplay();
    }

    function updateAzStatsDisplay() {
        // Calculate stats for CURRENT filter
        // If currentAzFilter is null, it means ALL
        const prefix = currentAzFilter; // null or 'a'
        // If user manually searched something, we should probably show stats for that search result?
        // But user asked for "All A B C... right side". Usually implies the category stats.
        // Let's stick to the selected category (ALL or Letter).

        // If user is searching manually, currentAzFilter gets cleared to null (ALL mostly), 
        // but maybe we just show "Custom Search" stats?
        // Let's rely on targetList in renderVocabList for accurate counts of what's shown.
        // BUT the user asked for context of the A-Z bar.
        // Let's strict follow: Selected A-Z item stats.

        const s = getStatsForPrefix(prefix);
        const label = prefix ? prefix.toUpperCase() : 'ALL';

        azStats.innerHTML = `
            <div style="font-weight:bold; margin-bottom:2px;">${label}</div>
            <span style="color:#4ade80">L: ${s.learned}</span> | 
            <span style="color:#f87171">U: ${s.unknown}</span>
        `;
    }

    // Call once on init
    populateAzBar(); // will allow re-calls

    function renderVocabList(manualSearchTerm = '') {
        const term = manualSearchTerm || searchVocabInput.value.trim().toLowerCase();
        let targetList = [];

        // refresh the markers in case status changed
        // We need to re-run populateAzBar to update green dots, but we don't want to lose event listeners...
        // Actually re-generating is fine, it's cheap enough.
        // But if we regenerate, we need to make sure we don't break the current loop.
        // Let's just update the bar classes separately. 
        // For simplicity, let's just recall currently.

        // We'll update stats display at the end.

        // 1. Filter Logic
        if (currentAzFilter) {
            // A-Z Mode: Strictly starts with
            targetList = allSortedWords.filter(w => w.startsWith(currentAzFilter));
        } else if (term) {
            // Search Mode: Smart Sort (Starts With > Contains)
            const startsWith = [];
            const contains = [];

            allSortedWords.forEach(w => {
                if (w.startsWith(term)) {
                    startsWith.push(w);
                } else if (w.includes(term)) {
                    contains.push(w);
                }
            });

            targetList = [...startsWith, ...contains];
        } else {
            // Show All
            targetList = allSortedWords;
        }

        let htmlBuffer = '';
        let count = 0;

        // render max 500 to avoid freezing if list is huge?
        // For 3500 words, browsers handle it "okay" but paginating is safer.
        // User asked for "show all words", so we render all for now, optimized string concat.

        for (const word of targetList) {
            const status = getWordStatus(word) || { learned: false, source: 1 };
            const meaning = wordValues[word] ? wordValues[word].meaning : 'Manual Entry';

            htmlBuffer += `
                <tr>
                    <td>
                        <div class="word-cell">
                            <strong>${word}</strong>
                            <span class="vocab-meaning">${escapeHtml(meaning)}</span>
                        </div>
                    </td>
                    <td>
                        <span class="status-badge ${status.learned ? 'status-learned' : 'status-unknown'}"
                              onclick="window.toggleWordStatus('${word}')">
                            ${status.learned ? 'Learned' : 'Unknown'}
                        </span>
                    </td>
                    <td>
                        <span class="source-badge source-${status.source}">
                            ${status.source === 1 ? 'Default' : 'Manual'}
                        </span>
                    </td>
                    <td>
                        <button class="btn-delete" onclick="window.deleteWord('${word}')">Delete</button>
                    </td>
                </tr>
            `;
            count++;
        }

        if (count === 0) {
            htmlBuffer = `<tr><td colspan="4" style="text-align: center;">No words found</td></tr>`;
        }

        vocabList.innerHTML = htmlBuffer;

        // Post-render updates
        // Re-evaluate dots and stats
        // We can optimize this by only toggling classes, but full re-gen is safe here.
        // Ensure no infinite loop. renderVocabList calls populateAzBar? No, populateAzBar calls renderVocabList.
        // So we can call populateAzBar here IF we are careful not to create a loop.
        // populateAzBar adds click listeners which call renderVocabList. That's fine.
        // calling populateAzBar() here will re-render the DOM of A-Z bar.
        populateAzBar();
    }

    window.toggleWordStatus = function (word) {
        const status = getWordStatus(word) || { learned: false, source: 1 };
        setWordStatus(word, !status.learned, status.source);
        renderVocabList(searchVocabInput.value.trim().toLowerCase());
        processText(inputText.value.trim()); // Sync
    };

    window.deleteWord = function (word) {
        if (vocabData[word]) {
            delete vocabData[word];

            unsavedChanges = true; // Deletion is a change

            if (!wordValues[word]) {
                updateSortedList();
                updateTotalCount();
            }
            renderVocabList(searchVocabInput.value.trim().toLowerCase());
        }
    };

    function escapeHtml(text) {
        if (!text) return '';
        return text.replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    // --- Flash Card Game Logic ---

    const fcSetupModal = document.getElementById('fcSetupModal');
    const fcGameModal = document.getElementById('fcGameModal');
    const reviewVocabBtn = document.getElementById('reviewVocabBtn');
    const fcStartBtn = document.getElementById('fcStartBtn');
    const fcSetupCancelBtn = document.getElementById('fcSetupCancelBtn');
    const fcCloseBtn = document.getElementById('fcCloseBtn');
    const fcLetterFilter = document.getElementById('fcLetterFilter');
    const fcStatusFilter = document.getElementById('fcStatusFilter');

    // Game State
    let fcDeck = [];
    let fcWrongList = []; // Track incorrect answers
    let fcCurrentIndex = 0;
    let fcScore = 0;
    let fcWaitingForClick = false; // For pause state

    if (reviewVocabBtn) {
        reviewVocabBtn.addEventListener('click', showGameSetup);
    }

    if (fcSetupCancelBtn) fcSetupCancelBtn.addEventListener('click', () => fcSetupModal.classList.add('hidden'));

    // Modified Exit Logic: Show Summary first if there are errors
    if (fcCloseBtn) fcCloseBtn.addEventListener('click', () => {
        if (fcWrongList.length > 0 && !fcWaitingForClick) {
            showSummaryAndExit();
        } else {
            fcGameModal.classList.add('hidden');
        }
    });

    if (fcStartBtn) fcStartBtn.addEventListener('click', startFlashCardGame);

    function showGameSetup() {
        // Populate Letters
        fcLetterFilter.innerHTML = '<option value="all">All Letters</option>';
        const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
        letters.forEach(l => {
            const opt = document.createElement('option');
            opt.value = l.toLowerCase();
            opt.textContent = l;
            fcLetterFilter.appendChild(opt);
        });

        // Current filter context? Maybe preselect based on Vocab Manager view?
        // Let's stick to defaults for now.
        fcSetupModal.classList.remove('hidden');
    }

    function startFlashCardGame() {
        const letter = fcLetterFilter.value;
        const statusMode = fcStatusFilter.value;

        // 1. Build Deck
        let candidates = allSortedWords.filter(w => {
            if (letter !== 'all' && !w.startsWith(letter)) return false;
            const s = getWordStatus(w) || { learned: false };
            if (statusMode === 'unknown' && s.learned) return false;
            if (statusMode === 'learned' && !s.learned) return false;
            if (!wordValues[w] || !wordValues[w].meaning) return false;
            return true;
        });

        if (candidates.length < 4) {
            alert("Not enough words found with these criteria (Need at least 4).");
            return;
        }

        candidates = candidates.sort(() => 0.5 - Math.random());
        fcDeck = candidates.slice(0, 20);

        // Init Game
        fcCurrentIndex = 0;
        fcScore = 0;
        fcWrongList = []; // Reset wrong list
        fcWaitingForClick = false;
        fcSetupModal.classList.add('hidden');
        fcGameModal.classList.remove('hidden');

        // Add global click listener for "Pause" state
        // We use an overlay now
        const overlay = document.getElementById('fcClickOverlay');
        if (overlay) {
            overlay.onclick = handleOverlayClick;
        }

        renderCard();
    }

    function handleOverlayClick(e) {
        // Only trigger if we are waiting for a click (Pause on Error)
        if (fcWaitingForClick) {
            // Check if we are in Summary mode or Error mode
            // If Summary mode, this click closes the game
            const isSummary = document.getElementById('fcSummaryContainer');
            if (isSummary) {
                fcGameModal.classList.add('hidden');
                document.getElementById('fcClickOverlay').style.display = 'none';
                return;
            }

            // If Error mode, advance to next card
            fcWaitingForClick = false;
            fcCurrentIndex++;
            document.getElementById('fcClickOverlay').style.display = 'none'; // text
            renderCard();
        }
    }

    function showSummaryAndExit() {
        // Render Summary
        const contentDiv = fcGameModal.querySelector('.modal-content');

        let html = `<h3>Review Incorrect Words</h3>
                    <div id="fcSummaryContainer" style="max-height: 300px; overflow-y: auto; text-align: left; margin-bottom: 20px;">
                        <ul style="list-style: none; padding: 0;">`;

        fcWrongList.forEach(item => {
            html += `<li style="margin-bottom: 8px; border-bottom: 1px solid #eee; padding-bottom: 4px;">
                        <strong style="color: #ef4444;">${item.word}</strong><br>
                        <span style="color: #64748b; font-size: 0.9em;">${item.meaning}</span>
                     </li>`;
        });

        html += `   </ul>
                    </div>
                    <div style="text-align: center; color: #94a3b8; font-size: 0.9em;">
                        (Click anywhere to close)
                    </div>`;

        contentDiv.innerHTML = html;
        fcWaitingForClick = true;
        document.getElementById('fcClickOverlay').style.display = 'block'; // Enable overlay
    }

    function renderCard() {
        if (fcCurrentIndex >= fcDeck.length) {
            // Game Over
            if (fcWrongList.length > 0) {
                showSummaryAndExit();
            } else {
                alert(`Perfect Score! ${fcScore}/${fcDeck.length}`);
                fcGameModal.classList.add('hidden');
            }
            // Refresh list if statuses changed
            renderVocabList(searchVocabInput.value.trim().toLowerCase());
            return;
        }

        const word = fcDeck[fcCurrentIndex];
        const data = wordValues[word];
        const mode = Math.random() > 0.5 ? 'EnToCn' : 'CnToEn';

        // Re-inject structure if needed
        if (!document.getElementById('fcOptions')) {
            const contentDiv = fcGameModal.querySelector('.modal-content');
            contentDiv.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
                    <span id="fcProgress"></span>
                    <button id="fcCloseBtnInternal" class="btn-delete" style="padding: 4px 8px;">Exit</button>
                </div>
                <div id="fcCard" style="flex: 1; display: flex; align-items: center; justify-content: center; background: #f8fafc; border: 2px solid #e2e8f0; border-radius: 12px; margin-bottom: 20px; padding: 20px; text-align: center; min-height: 120px; position: relative;">
                    <div id="fcQuestion" style="font-size: 2em; font-weight: bold; color: #1e293b;"></div>
                    <div id="fcFeedback" style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 4em; font-weight: bold; background: rgba(255,255,255,0.9); border-radius: 10px; opacity: 0; pointer-events: none; transition: opacity 0.3s;"></div>
                </div>
                <div id="fcOptions" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;"></div>
             `;
            document.getElementById('fcCloseBtnInternal').addEventListener('click', () => {
                if (fcWrongList.length > 0) showSummaryAndExit();
                else {
                    fcGameModal.classList.add('hidden');
                    document.getElementById('fcClickOverlay').style.display = 'none';
                }
            });
        }

        const pSpan = document.getElementById('fcProgress');
        const qDiv = document.getElementById('fcQuestion');
        const fDiv = document.getElementById('fcFeedback');
        const oDiv = document.getElementById('fcOptions');

        // Hide overlay initially
        const overlay = document.getElementById('fcClickOverlay');
        if (overlay) overlay.style.display = 'none';

        pSpan.textContent = `Word ${fcCurrentIndex + 1}/${fcDeck.length}`;
        fDiv.style.opacity = '0';
        oDiv.innerHTML = '';

        // Question (Removed Prompt text per request)
        if (mode === 'EnToCn') {
            qDiv.innerHTML = `<div style="font-size:1.5em">${word}</div>`;
        } else {
            // Removed "What is this in English?"
            qDiv.innerHTML = `<div style="font-size:1.2em;">${data.meaning}</div>`;
        }

        // Distractors
        // Logic: 3 distractors. MUST be from Unknown words if possible.
        // Pool: All words EXCLUDING current.
        let pool = allSortedWords.filter(w => w !== word && wordValues[w] && wordValues[w].meaning);

        // Prioritize Unknowns for distractors
        let unknownPool = pool.filter(w => {
            const s = getWordStatus(w);
            return s && !s.learned;
        });

        let distractors = [];
        if (unknownPool.length >= 3) {
            // Pick 3 from unknowns
            distractors = unknownPool.sort(() => 0.5 - Math.random()).slice(0, 3);
        } else {
            // Not enough unknowns, fill with others
            const needed = 3 - unknownPool.length;
            const otherPool = pool.filter(w => !unknownPool.includes(w));
            distractors = [...unknownPool, ...otherPool.sort(() => 0.5 - Math.random()).slice(0, needed)];
        }

        // Options Array (Correct + Distractors)
        let options = [{ word: word, correct: true }, ...distractors.map(d => ({ word: d, correct: false }))];
        // Shuffle Options
        options = options.sort(() => 0.5 - Math.random());

        // Render Buttons
        options.forEach(opt => {
            const btn = document.createElement('button');
            btn.className = 'fc-option';
            btn.style.cssText = "padding: 15px; font-size: 1.1em; cursor: pointer; background: white; border: 1px solid #cbd5e1; border-radius: 8px; transition: all 0.2s;";

            // Text logic
            if (mode === 'EnToCn') {
                // Answer is Meaning
                btn.textContent = wordValues[opt.word].meaning;
            } else {
                // Answer is Word
                btn.textContent = opt.word;
            }

            btn.onclick = (e) => {
                e.stopPropagation(); // Prevent bubbling to modal background click
                handleAnswer(opt, btn, word, mode);
            };
            oDiv.appendChild(btn);
        });
    }

    function handleAnswer(choice, btnElement, currentWord, mode) {
        // If already waiting, ignore clicks on buttons (though they should be disabled)
        if (fcWaitingForClick) return;

        const fDiv = document.getElementById('fcFeedback');

        // Disable all buttons
        const allBtns = document.querySelectorAll('.fc-option');
        allBtns.forEach(b => b.disabled = true);

        if (choice.correct) {
            // Correct!
            btnElement.style.background = '#dcfce7'; // green-100
            btnElement.style.borderColor = '#22c55e';
            fDiv.textContent = '✓';
            fDiv.style.color = '#22c55e';
            fcScore++;

            // Auto-Update removed per user request
            // if (wasUnknown) { ... }
            fDiv.style.opacity = '1';

            // Auto-advance
            setTimeout(() => {
                fcCurrentIndex++;
                renderCard();
            }, 800); // 0.8s for correct

        } else {
            // Wrong!
            btnElement.style.background = '#fee2e2'; // red-100
            btnElement.style.borderColor = '#ef4444';
            fDiv.textContent = '✗';
            fDiv.style.color = '#ef4444';

            // Highlight the correct one
            allBtns.forEach(b => {
                // We need to match the text content to identify the correct button visually if we didn't store ID
                // But we know the logic:
                // If mode EnToCn, look for meaning. If CnToEn, look for word.
                const targetText = mode === 'EnToCn' ? wordValues[currentWord].meaning : currentWord;
                if (b.textContent === targetText) {
                    b.style.background = '#dcfce7';
                    b.style.borderColor = '#22c55e';
                }
            });

            fDiv.style.opacity = '1';

            // Add to Wrong List
            fcWrongList.push({
                word: currentWord,
                meaning: wordValues[currentWord].meaning
            });

            // PAUSE and Wait for Click
            fcWaitingForClick = true; // Use global flag
            // Toast or text to say "Click to continue"
            fDiv.innerHTML = '✗<br><div style="font-size:0.2em; color:#333; margin-top:5px;">Click anywhere to continue</div>';

            // Activate Overlay
            document.getElementById('fcClickOverlay').style.display = 'block';
        }

        // Update list in background so we see changes live if we peek?
        // Better to wait until end or small batches. But `setWordStatus` updates memory.
    }


    // --- Exit Protection and Autosave ---

    function getFormattedDateTime() {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        const hh = String(now.getHours()).padStart(2, '0');
        const min = String(now.getMinutes()).padStart(2, '0');
        const sec = String(now.getSeconds()).padStart(2, '0');
        return `${yyyy}${mm}${dd}_${hh}${min}${sec}`;
    }

    function triggerAutosave() {
        // Collect all data
        const allRoots = new Set([...Object.keys(wordValues), ...Object.keys(vocabData)]);
        const sortedWords = Array.from(allRoots).sort();

        if (sortedWords.length === 0) return;

        let csvContent = "Word,Meaning,Plural,Present_Participle,Past_Tense,Past_Participle,Learned,Source\n";
        sortedWords.forEach(word => {
            const status = getWordStatus(word) || { learned: false, source: 1 };
            const dictInfo = wordValues[word];
            const meaning = dictInfo ? `"${dictInfo.meaning}"` : "";
            const rawCols = dictInfo ? dictInfo.rawCols : ["", "", "", ""];

            const line = [
                word,
                meaning,
                rawCols[0] || "-",
                rawCols[1] || "-",
                rawCols[2] || "-",
                rawCols[3] || "-",
                status.learned,
                status.source
            ].join(",");
            csvContent += line + "\n";
        });

        const blob = new Blob(["\uFEFF" + csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.setAttribute("href", url);
        link.setAttribute("download", `单词表autosave_${getFormattedDateTime()}.csv`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();

        setTimeout(() => {
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
        }, 100);
    }

    window.addEventListener('beforeunload', (e) => {
        if (!unsavedChanges) return; // Exit cleanly if no changes

        // 1. Trigger the autosave download
        triggerAutosave();

        // 2. Show confirmation dialog
        e.preventDefault();
        e.returnValue = ''; // Standard way to trigger default dialog
    });

})();
