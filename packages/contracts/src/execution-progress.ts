/** Execution facts always use the latest submitted result, independent of review filters. */
export function executionProgress(input: {
  state:string;
  totalItems:number;
  reportedItems:number;
  notExecutedItems:number|undefined;
  lastProgressItems:number|undefined;
}){
  const ended=['completed','terminated','interrupted'].includes(input.state);
  const executed = input.notExecutedItems===undefined ? undefined : input.reportedItems-input.notExecutedItems;
  const count = ended?executed:input.lastProgressItems;
  return {
    ended,
    count,
    label: count===undefined?(ended?'执行数量待核对':'尚未上报进度'):`${ended?'已执行':'上报进度'} ${count}/${input.totalItems}`,
    lastReported:ended && input.lastProgressItems!==undefined && count!==input.lastProgressItems?`最后上报 ${input.lastProgressItems}/${input.totalItems}`:undefined,
    returned:`已回传 ${input.reportedItems}/${input.totalItems}`,
  };
}
