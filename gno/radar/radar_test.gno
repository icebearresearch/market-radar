package market_radar_v1

import (
 "testing"
 "time"
)

const baseline = "100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100"

func TestMath(t *testing.T) {
 r := Rule{PriceBPS:500,VolumeMilli:3000,Mode:"both"}
 if !evaluate(r,100,106,400,baseline) { t.Fatal("matching report rejected") }
 if evaluate(r,100,104,400,baseline) { t.Fatal("price below threshold accepted") }
 if evaluate(r,100,106,200,baseline) { t.Fatal("volume below threshold accepted") }
 r.Mode="either"
 if !evaluate(r,100,104,400,baseline) { t.Fatal("OR rejected") }
}
func TestMedian(t *testing.T) {
 if medianCSV("1,20,2,19,3,18,4,17,5,16,6,15,7,14,8,13,9,12,10,11") != 21 { t.Fatal("incorrect even median") }
}
func TestInvalidBaseline(t *testing.T) {
 defer func(){ if recover()==nil { t.Fatal("invalid baseline accepted") } }()
 medianCSV("100,100")
}
func TestOverflowRejected(t *testing.T) {
 defer func(){ if recover()==nil { t.Fatal("out of range accepted") } }()
 evaluate(Rule{},9223372036854775807,100,1,baseline)
}
func TestCreate(cur realm, t *testing.T) {
 rules=nil
 id:=CreateRule(cross(cur),"gno:demo:GNOT",cur.Address(),5,5,500,3000,100,"both")
 if id!=0 || getRule(id).Version!=1 { t.Fatal("rule creation failed") }
 if getRule(id).Owner!=cur.Address() { t.Fatal("wrong rule owner") }
}

func setup(cur realm) int64 {
 rules=nil
 receipts=nil
 lastWindow=make(map[int64]int64)
 return CreateRule(cross(cur),"gno:demo:GNOT",cur.Address(),5,5,500,3000,100,"both")
}
func TestReportAndFrozenReceipt(cur realm,t *testing.T) {
 id:=setup(cur)
 now:=time.Now().Unix()
 SubmitReport(cross(cur),id,1,now,now-300,now-300,100,106,400,baseline,"fixture:math-001")
 frozen:=Receipt(0)
 UpdateRule(cross(cur),id,cur.Address(),5,5,700,4000,100,"both",true)
 if Receipt(0)!=frozen || ReceiptCount()!=1 { t.Fatal("receipt changed after rule update") }
}
func TestDuplicate(cur realm,t *testing.T) {
 id:=setup(cur)
 now:=time.Now().Unix()
 SubmitReport(cross(cur),id,1,now,now-300,now-300,100,106,400,baseline,"fixture:math-001")
 err:=revive(func(){ SubmitReport(cross(cur),id,1,now,now-300,now-300,100,106,400,baseline,"fixture:math-001") })
 if err!="duplicate or old window" {t.Fatalf("unexpected result: %v",err)}
}
func TestStale(cur realm,t *testing.T) {
 id:=setup(cur)
 now:=time.Now().Unix()-121
 err:=revive(func(){ SubmitReport(cross(cur),id,1,now,now-300,now-300,100,106,400,baseline,"fixture:math-001") })
 if err!="stale or future report" {t.Fatalf("unexpected result: %v",err)}
}
func TestWrongReporter(cur realm,t *testing.T) {
 id:=setup(cur)
 rules[id].Reporter=address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
 now:=time.Now().Unix()
 err:=revive(func(){ SubmitReport(cross(cur),id,1,now,now-300,now-300,100,106,400,baseline,"fixture:math-001") })
 if err!="reporter required" {t.Fatalf("unexpected result: %v",err)}
}
func TestWrongOwner(cur realm,t *testing.T) {
 id:=setup(cur)
 rules[id].Owner=address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
 err:=revive(func(){ UpdateRule(cross(cur),id,cur.Address(),5,5,500,3000,100,"both",false) })
 if err!="owner required" {t.Fatalf("unexpected result: %v",err)}
}
func TestWrongWindow(cur realm,t *testing.T) {
 id:=setup(cur)
 now:=time.Now().Unix()
 err:=revive(func(){ SubmitReport(cross(cur),id,1,now,now-60,now-300,100,106,400,baseline,"fixture:math-001") })
 if err!="timeframe mismatch" {t.Fatalf("unexpected result: %v",err)}
}
func TestDisabled(cur realm,t *testing.T) {
 id:=setup(cur)
 UpdateRule(cross(cur),id,cur.Address(),5,5,500,3000,100,"both",false)
 now:=time.Now().Unix()
 err:=revive(func(){ SubmitReport(cross(cur),id,2,now,now-300,now-300,100,106,400,baseline,"fixture:math-001") })
 if err!="inactive rule version" {t.Fatalf("unexpected result: %v",err)}
}
