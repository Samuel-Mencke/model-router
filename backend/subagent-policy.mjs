// This guidance is appended at request time, rather than altering editable user prompts.
// It is advisory only: external clients control the actual child-agent process.
export function subagentGuidance(profile){
 const alias=String(profile.alias);
 const effort=profile.reasoning==='none'?'no additional reasoning':profile.reasoning;
 return [
  '[Delegated-agent configuration]',
  'When you call a subagent/delegation tool and the tool allows child model/provider settings,',
  'request the SAME configured provider, model alias and thinking effort as your parent:',
  'API base URL: '+(process.env.MODEL_ROUTER_ORIGIN?.split(',')[0] || 'http://localhost:3000')+'/v1',
  'Provider: this GLM Console OpenAI/Anthropic-compatible gateway.',
  'Model ID: '+alias,
  'Reasoning effort: '+effort+'.',
  'Underlying upstream model: '+String(profile.upstream)+'.',
  'Prefer inheriting the parent client\'s existing API credentials and routing settings.',
  'NEVER copy, request, reveal, embed, or transmit an API key in tool arguments, task descriptions, or logs.',
  'If the delegation tool cannot select provider/model/reasoning, it is not possible to enforce this via a prompt.',
  'Never claim you configured the child runtime without actually doing so.',
  'Use the delegated child only if authorized and supported by the client.',
  '[/Delegated-agent configuration]'
 ].join('\n');
}
