const ncc = require('@vercel/ncc');
const fs = require('fs');
const path = require('path');
const { XMLParser, XMLBuilder } = require('fast-xml-parser');

async function build() {
    const { code } = await ncc(path.join(__dirname, 'transpiled/index.js'), {
        minify: false
    });

    const fixedCode = code.replace(
        /if\s*\(\/.*?\/i?\.exec\(urlStr\)\)\s*\{\s*urlStr\s*=\s*new\s+URL\(urlStr\)\.toString\(\);\s*\}/g,
        ''
    ).replace(
        /(method:\s*request\.method,)/,
        "$1 maxHeaderSize: 5*1024*1024,"
    );

    // Embed the userscript built from mods/ so the widget never loads code from a CDN at runtime.
    const userScriptPath = path.join(__dirname, '../../dist/userScript.js');
    if (!fs.existsSync(userScriptPath)) {
        throw new Error(`${userScriptPath} not found. Build the userscript first (cd mods && npm run build).`);
    }

    const userScript = fs.readFileSync(userScriptPath, 'utf8');
    if (!userScript.trim()) {
        throw new Error(`${userScriptPath} is empty.`);
    }

    const placeholder = '"__MYOWNTUBE_USERSCRIPT_PLACEHOLDER__"';
    const placeholderCount = fixedCode.split(placeholder).length - 1;
    if (placeholderCount !== 1) {
        throw new Error(`Expected the userscript placeholder exactly once in the bundled code, found ${placeholderCount}.`);
    }

    // Function replacement so "$" sequences in the userscript are not interpreted.
    const bundledCode = fixedCode.replace(placeholder, () => JSON.stringify(userScript));

    if (bundledCode.indexOf('cdn.jsdelivr.net') !== -1) {
        throw new Error('The bundled service code still references cdn.jsdelivr.net.');
    }

    const outDir = path.join(__dirname, 'dist');
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir);

    fs.writeFileSync(path.join(outDir, 'index.js'), bundledCode);
}

if (process.argv[2] === 'remove-cobalt-flags') {
    let configXml = fs.readFileSync(path.join(__dirname, '../config.xml'), 'utf8');
    fs.writeFileSync(path.join(__dirname, '../config.xml.bak'), configXml);
    configXml = configXml.replace(/^(\s*)\r?\n/gm, '$1<_blank_line_/>\n');

    const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '',
        parseAttributeValue: false,
        preserveOrder: true
    });
    const configObj = parser.parse(configXml);

    const widgetNode = configObj.find(node => node.widget);

    if (widgetNode && widgetNode.widget) {
        widgetNode.widget = widgetNode.widget.filter(child => {
            if (child['tizen:metadata']) {
                const attributes = child[':@'];
                if (attributes) {
                    const key = attributes.key;
                    if (
                        key === 'http://samsung.com/tv/metadata/pkgid' ||
                        key === 'http://samsung.com/tv/metadata/nativeID' ||
                        key === 'http://samsung.com/tv/metadata/native.userdata'
                    ) {
                        return false; // Remove these nodes
                    }
                }
            }
            return true;
        });

        const serviceNode = widgetNode.widget.find(child => child['tizen:service']);
        if (serviceNode && serviceNode[':@']) {
            delete serviceNode[':@']['auto-restart'];
            delete serviceNode[':@']['on-boot'];
        }
    }

    const builder = new XMLBuilder({
        ignoreAttributes: false,
        attributeNamePrefix: '',
        format: true,
        indentBy: '    ',
        suppressEmptyNode: false,
        preserveOrder: true
    });

    let updatedConfigXml = builder.build(configObj);
    updatedConfigXml = updatedConfigXml.replace(/^\s*<_blank_line_>([\s\S]*?)<\/_blank_line_>\r?\n/gm, '\n');
    updatedConfigXml = updatedConfigXml.replace(/^\s*<_blank_line_.*\/>\r?\n/gm, '\n');

    fs.writeFileSync(path.join(__dirname, '../config.xml'), updatedConfigXml);
} else if (process.argv[2] === 'set-cobalt-proxy') {
    const configXml = fs.readFileSync(path.join(__dirname, '../config.xml'), 'utf8');
    fs.writeFileSync(path.join(__dirname, '../config.xml.bak'), configXml);
    fs.writeFileSync(path.join(__dirname, '../config.xml'), configXml.replace('http://127.0.0.2:8101', 'http://tizentube:8101'));
} else build().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
}).finally(() => {
    // transpiled/ is scratch output: never leave it behind, not even when a check fails.
    fs.rmSync(path.join(__dirname, 'transpiled'), { recursive: true, force: true });
});