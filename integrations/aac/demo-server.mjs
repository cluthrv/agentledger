// A small MCP server with made-up data, for run-mcp.mjs.
import { fromDemo } from './sdk.mjs';
const { McpServer } = await fromDemo('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = await fromDemo('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = await fromDemo('zod');

const server = new McpServer({ name: 'orders', version: '0.1.0' });
const schema = { orderId: z.string(), amount: z.string() };
server.registerTool('refund_order', { description: 'Refund an order.', inputSchema: schema }, async ({ orderId, amount }) => {
  if (orderId === 'ORD-3') throw new Error('payment processor connection lost');
  return { content: [{ type: 'text', text: JSON.stringify({ orderId, refunded: amount }) }] };
});
await server.connect(new StdioServerTransport());
