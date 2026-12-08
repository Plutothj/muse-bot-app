/**
 * Offline mock chat transport.
 *
 * AGENTS.md requires the whole loop — send → streaming reply → approval →
 * artifact — to work with no backend attached. This module fabricates a
 * protocol-correct AI SDK UI message stream so the real `useChat` state
 * machine (streaming flag, stop button, message parts) is exercised exactly
 * as it would be against production.
 */

import { createUIMessageStream, createUIMessageStreamResponse } from 'ai';

type Reply = { text: string; a2ui?: Record<string, unknown> };

const FALLBACK_REPLIES: Reply[] = [
  {
    text:
      '收到。我先把这件事拆成三步：\n\n' +
      '1. 读取你最近的日程与账单上下文\n' +
      '2. 整理成可执行的清单\n' +
      '3. 需要你拍板的地方我会发审批卡\n\n' +
      '（当前未连接云端，以上为本地模拟回复。）',
  },
];

function pickReply(input: string): Reply {
  const text = input.toLowerCase();

  if (text.includes('快递') || text.includes('取件') || text.includes('包裹')) {
    return {
      text:
        '查了一下你的待取包裹：\n\n' +
        '- 顺丰 **SF14398920** · 已到丰巢 4-2-108\n' +
        '- 京东 **JD0029183** · 派送中，预计今天 18:00 前\n\n' +
        '快到家时我会再提醒你一次。',
    };
  }

  if (text.includes('开支') || text.includes('记账') || text.includes('报销')) {
    return {
      text:
        '已经把这个月的账单归好类了。\n\n' +
        '- 餐饮 ¥1,240\n' +
        '- 交通 ¥380\n' +
        '- 订阅 ¥268\n\n' +
        '我给你生成了一块可交互的看板，点开就能改数字。',
      a2ui: {
        createSurface: {
          surfaceId: `mock-expense-${Date.now()}`,
          rootComponentId: 'card_root',
          components: [
            { id: 'card_root', component: 'Card', child: 'col_main' },
            {
              id: 'col_main',
              component: 'Column',
              children: ['txt_title', 'picker_scope', 'txt_note', 'row_actions'],
            },
            {
              id: 'txt_title',
              component: 'Text',
              text: { literalString: '本月开支归类' },
              usageHint: 'h2',
            },
            {
              id: 'picker_scope',
              component: 'ChoicePicker',
              label: { literalString: '归类方式' },
              options: ['按商户', '按类别', '按时间'],
              selection: { path: '/expense/mode' },
            },
            {
              id: 'txt_note',
              component: 'Text',
              text: { literalString: '总额 ¥1,888 · 需要我把餐饮发票单独导一份吗？' },
              usageHint: 'body',
            },
            { id: 'row_actions', component: 'Row', children: ['btn_export', 'btn_ok'] },
            {
              id: 'btn_export',
              component: 'Button',
              variant: 'borderless',
              label: { literalString: '导出 Excel' },
              action: { name: 'export_expense' },
            },
            {
              id: 'btn_ok',
              component: 'Button',
              variant: 'primary',
              label: { literalString: '这样就行' },
              action: { name: 'confirm_expense' },
            },
          ],
          dataModel: { expense: { mode: '按类别' } },
        },
      },
    };
  }

  if (text.includes('简报') || text.includes('日程') || text.includes('天气')) {
    return {
      text:
        '今天的简报：\n\n' +
        '- **09:30** 产品评审（会议室 A，提前 15 分钟出发）\n' +
        '- 下午有 60% 概率阵雨，记得带伞\n' +
        '- 2 个包裹在途，其中 1 个今天送达\n\n' +
        '需要我明早 8 点固定发一份吗？',
    };
  }

  if (text.includes('你好') || text.includes('hi') || text.includes('hello')) {
    return { text: '在。今天想让我帮你处理点什么？' };
  }

  return FALLBACK_REPLIES[0];
}

const CHUNK_DELAY_MS = 22;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Builds a UI-message-stream SSE Response that mirrors what the cloud agent
 * would send, including optional A2UI frames.
 */
/** Shape the AI SDK sends to the transport; used by the offline fallback. */
export type MockChatBody =
  | { messages?: Array<{ role: string; parts?: Array<{ type: string; text?: string }> }> }
  | undefined;

export function createMockChatResponse(
  requestBody: MockChatBody,
  threadId = 'main',
): Response {
  const lastUserText =
    requestBody?.messages
      ?.filter((message) => message.role === 'user')
      .at(-1)
      ?.parts?.filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('') ?? '';

  const reply = pickReply(lastUserText);

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      writer.write({ type: 'start' });

      const textId = `text-${Date.now()}`;
      writer.write({ type: 'text-start', id: textId });

      // Stream in small slices so the cursor and block-level memoisation are
      // both visibly exercised.
      const pieces = reply.text.match(/[\s\S]{1,4}/g) ?? [reply.text];
      for (const piece of pieces) {
        writer.write({ type: 'text-delta', id: textId, delta: piece });
        await sleep(CHUNK_DELAY_MS);
      }

      writer.write({ type: 'text-end', id: textId });

      // A2UI travels on the same channel in production; here we call the store
      // directly so the mock needs no SSE frame parsing.
      if (reply.a2ui) {
        const { useA2UIStore } = await import('@/src/components/a2ui/useA2UIStore');
        const { useMuseStore } = await import('@/src/store/useMuseStore');
        const message = reply.a2ui as never;
        useA2UIStore.getState().applyMessage(message);

        const surfaceId = (reply.a2ui.createSurface as { surfaceId: string }).surfaceId;
        useMuseStore.getState().addMessage({
          id: `a2ui-${surfaceId}`,
          threadId,
          role: 'agent',
          kind: 'a2ui_surface',
          a2uiSurfaceId: surfaceId,
          createdAt: new Date().toISOString(),
        });
      }
    },
  });

  return createUIMessageStreamResponse({ stream });
}
