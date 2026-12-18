# loopmem

LoopMem is the memory layer for AI agents. It gives an agent persistent, multi-tenant memory of
facts, conversations and executable skills, stored in your own Postgres with pgvector.

```bash
npm install loopmem
```

```ts
import { createLocalMemory } from 'loopmem';

const memory = await createLocalMemory({ vectorStore, embedder, llm });

await memory.user('alice').remember('Prefers dark mode. Speaks Portuguese.');
const facts = await memory.user('alice').recall('UI preferences');
```

Memory is scoped by user, session, agent and skill set, and the API has four verbs: `remember`,
`recall`, `forget` and `reflect`.

## Requirements

- Node.js 20 or later
- PostgreSQL 14 or later with pgvector 0.5 or later
- An LLM API key for fact extraction and reflection (any OpenAI-compatible endpoint)
- An embedder: on-device by default, or OpenAI, Ollama, Voyage or Google

## Links

- Source and full documentation: https://github.com/getloopscale/loop-mem
- Website: https://www.getloopscale.com/

## License

MIT
