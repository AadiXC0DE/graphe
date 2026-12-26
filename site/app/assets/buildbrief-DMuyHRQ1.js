function e(e,t){return[e.trim(),``,`Build ${t===null||t.trim()===``?`the plan above`:`${t.trim()} using the plan above`}.`,``,`Turn this document into a plan for building it, and tell me the plan.

Use the numbered form ("1. Make the header sticky"), one step per line, in the order the work should happen.
Keep each step small enough to finish and verify on its own. For every step:
  - say what one change it makes, in a sentence a non-technical reader could check
  - put the acceptance criteria under it, starting with "Acceptance:"
  - where a command can prove it, put the test under it starting with "Test:"

Only put a step in the plan because the document asks for it. Do not invent extra scope.

Change nothing while I look. This is the planning pass.`].join(`
`)}export{e as asBuildRequest};