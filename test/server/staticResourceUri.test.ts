import { Client } from '../../src/client/index.js';
import { InMemoryTransport } from '../../src/inMemory.js';
import { McpServer, ResourceTemplate } from '../../src/server/mcp.js';
import { ErrorCode, McpError } from '../../src/types.js';

async function connect(mcpServer: McpServer) {
    const client = new Client({ name: 'test-client', version: '1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), mcpServer.connect(serverTransport)]);
    return client;
}

describe('McpServer static resource URI normalization', () => {
    test.each([
        { registeredUri: 'https://example.com', normalizedUri: 'https://example.com/' },
        { registeredUri: 'file:///Q3 report.md', normalizedUri: 'file:///Q3%20report.md' },
        { registeredUri: 'docs://menus/café', normalizedUri: 'docs://menus/caf%C3%A9' }
    ])(
        'lists $registeredUri as registered and reads both registered and normalized spellings',
        async ({ registeredUri, normalizedUri }) => {
            const mcpServer = new McpServer({ name: 'test-server', version: '1.0' });
            mcpServer.registerResource('doc', registeredUri, {}, async uri => ({
                contents: [{ uri: uri.href, text: `content for ${registeredUri}` }]
            }));

            const client = await connect(mcpServer);

            const listed = await client.listResources();
            expect(listed.resources).toEqual([expect.objectContaining({ name: 'doc', uri: registeredUri })]);

            const fromRegistered = await client.readResource({ uri: registeredUri });
            expect(fromRegistered.contents).toEqual([{ uri: normalizedUri, text: `content for ${registeredUri}` }]);

            const fromNormalized = await client.readResource({ uri: normalizedUri });
            expect(fromNormalized.contents).toEqual([{ uri: normalizedUri, text: `content for ${registeredUri}` }]);
        }
    );

    test('ignores unparseable registered static resource URIs when reading valid resources', async () => {
        const mcpServer = new McpServer({ name: 'test-server', version: '1.0' });
        mcpServer.registerResource('invalid', 'no-scheme', {}, async uri => ({
            contents: [{ uri: uri.href, text: 'invalid' }]
        }));
        mcpServer.registerResource('valid', 'file:///Q3 report.md', {}, async uri => ({
            contents: [{ uri: uri.href, text: 'valid content' }]
        }));

        const client = await connect(mcpServer);

        const result = await client.readResource({ uri: 'file:///Q3 report.md' });
        expect(result.contents).toEqual([{ uri: 'file:///Q3%20report.md', text: 'valid content' }]);
    });

    test('prefers a matching static resource over a matching ResourceTemplate', async () => {
        const mcpServer = new McpServer({ name: 'test-server', version: '1.0' });
        mcpServer.registerResource('static-report', 'file:///Q3 report.md', {}, async uri => ({
            contents: [{ uri: uri.href, text: 'static content' }]
        }));
        mcpServer.registerResource('template-file', new ResourceTemplate('file:///{path}', { list: undefined }), {}, async uri => ({
            contents: [{ uri: uri.href, text: 'template content' }]
        }));

        const client = await connect(mcpServer);

        const staticResult = await client.readResource({ uri: 'file:///Q3 report.md' });
        expect(staticResult.contents).toEqual([{ uri: 'file:///Q3%20report.md', text: 'static content' }]);

        const normalizedStaticResult = await client.readResource({ uri: 'file:///Q3%20report.md' });
        expect(normalizedStaticResult.contents).toEqual([{ uri: 'file:///Q3%20report.md', text: 'static content' }]);

        const templateResult = await client.readResource({ uri: 'file:///other.md' });
        expect(templateResult.contents).toEqual([{ uri: 'file:///other.md', text: 'template content' }]);
    });

    test('throws McpError when reading a disabled static resource whose URI normalizes', async () => {
        const mcpServer = new McpServer({ name: 'test-server', version: '1.0' });
        const resource = mcpServer.registerResource('report', 'file:///Q3 report.md', {}, async uri => ({
            contents: [{ uri: uri.href, text: 'secret' }]
        }));
        resource.disable();

        const client = await connect(mcpServer);

        const error = await client.readResource({ uri: 'file:///Q3 report.md' }).catch(err => err);
        expect(error).toBeInstanceOf(McpError);
        expect((error as McpError).code).toBe(ErrorCode.InvalidParams);
        expect((error as McpError).message).toContain('Resource file:///Q3%20report.md disabled');
    });
});
