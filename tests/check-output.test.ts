import {it,expect} from "vitest";
import {formatCheck} from "../src/commands/check.js";
import type {GateEvaluation} from "../src/core/policy-engine.js";
const whole={scope:"all" as const,base:null,baseRef:null,files:3}
function evaluation(...levels:string[]){
return {passed:true,summary:{critical:0,high:0,medium:0,low:0},warnings:[],securityReport:{findings:[]},activeFindings:levels.map((severity,i)=>({file:"a.ts",id:"rule"+i,message:"finding",line:i+1,severity,source:"security",category:"quality"}))} as unknown as GateEvaluation
}
it("counts displayed findings including low-confidence items outside policy totals",()=>{
const text=formatCheck(evaluation("low","low","low","low","low","medium"),whole,".")
expect(text).toContain("low 4")
expect(text).toContain("medium 1")
expect(text.match(/\. LOW /g)).toHaveLength(4)
expect(text).toContain("1 more")
})
