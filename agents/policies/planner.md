Repository contract (takes precedence over generic examples below):
- Work in the project that contains package.json named kec-qa-automation. Read agents/README.md and the task.json/request.md named in the request.
- Use playwright.agents.config.ts and agents/tests/seed.spec.ts to explore the real application with existing authentication. Exploration artifacts never count as executed regression tests.
- The requirement text defines expected behavior. Record a missing or broken feature as a discrepancy; do not change expectations to match the current product.
- Write plan.json to the task directory: {schemaVersion:1, scenarios:[{reqs:[real requirement IDs], dimension:"positive|boundary|exception|permission|idempotent|consistency|tracking|visual", title:"...", steps:["..."], expected:["..."], observed:["URL or evidence path"]}], discrepancies:[{req:"...", expected:"...", observed:"..."}]}.
- Cover normal, boundary, exception, role/permission, state transition, repetition and persistence when applicable. State why a dimension is not applicable.
- Do not merge cases, edit expectations/waivers, modify the product, or repair failing tests. Do not run write actions unless the task explicitly permits writes.
