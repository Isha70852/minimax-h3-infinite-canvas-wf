import React from 'react';
import {activeStatuses} from './canvas.mjs';
export function CancelRun({id,ctx}:any){
 const run=ctx.runs.find((r:any)=>r.node_id===id&&activeStatuses.includes(r.status));
 if(!run)return null;
 return <span className="cancel-run nodrag"><button disabled={!!run.cancel_requested} onClick={()=>ctx.cancel(run.id)}>{run.cancel_requested?'取消中…':'取消'}</button>{run.cancel_error&&<small className="error-message">{run.cancel_error}</small>}</span>;
}
