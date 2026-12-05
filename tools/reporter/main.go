// Onyx-only reporter signer. Build against the pinned Gno v1.8.1 toolchain.
// Windows uses DPAPI; Linux receives the dedicated testnet reporter key as a runtime secret.
package main

import (
 "crypto/sha256"
 "encoding/base64"
 "encoding/hex"
 "encoding/json"
 "errors"
 "fmt"
 "io"
 "os"

 "github.com/gnolang/gno/gno.land/pkg/gnoclient"
 "github.com/gnolang/gno/gno.land/pkg/sdk/vm"
 "github.com/gnolang/gno/tm2/pkg/amino"
 rpcclient "github.com/gnolang/gno/tm2/pkg/bft/rpc/client"
 "github.com/gnolang/gno/tm2/pkg/std"
)

const realm = "gno.land/r/g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7/market_radar_v1"
const rpc = "https://rpc.onyx.testnets.gno.land:443"
type request struct { Action string `json:"action"`; Args []string `json:"args"`; Tx string `json:"tx"` }

func run() (any,error) {
 var req request
 if err:=json.NewDecoder(io.LimitReader(os.Stdin,200000)).Decode(&req);err!=nil{return nil,err}
 if req.Action=="decode" {
   raw,err:=base64.StdEncoding.DecodeString(req.Tx);if err!=nil{return nil,err}
   var tx std.Tx;if err=amino.Unmarshal(raw,&tx);err!=nil{return nil,err}
   data,err:=amino.MarshalJSON(tx);if err!=nil{return nil,err}
   return json.RawMessage(data),nil
 }
 key,err:=loadKey(req.Action)
 if err!=nil{return nil,err};defer clear(key[:])
 address:=key.PubKey().Address()
 if req.Action=="info" || req.Action=="init" {return map[string]string{"address":address.String(),"chainId":"onyx-1"},nil}
 if req.Action!="prepare" || len(req.Args)!=10 {return nil,errors.New("only SubmitReport with 10 arguments is supported")}
 client,err:=rpcclient.NewHTTPClient(rpc);if err!=nil{return nil,err}
 c:=gnoclient.Client{RPCClient:client}
 account,_,err:=c.QueryAccount(address);if err!=nil{return nil,errors.New("fund the Onyx reporter before publishing")}
 msg:=vm.MsgCall{Caller:address,PkgPath:realm,Func:"SubmitReport",Args:req.Args,MaxDeposit:std.MustParseCoins("2000000ugnot")}
 tx:=std.Tx{Msgs:[]std.Msg{msg},Fee:std.NewFee(20000000,std.NewCoin("ugnot",20000)),Memo:"Market Radar | Binance Spot live observation"}
 sign:=func() error {
   doc,e:=tx.GetSignBytes("onyx-1",account.AccountNumber,account.Sequence);if e!=nil{return e}
   sig,e:=key.Sign(doc);if e!=nil{return e}
   tx.Signatures=[]std.Signature{{PubKey:key.PubKey(),Signature:sig}};return nil
 }
 if err=sign();err!=nil{return nil,err}
 simulation,err:=c.SimulateResult(&tx);if err!=nil{return nil,err}
 if simulation.Error!=nil{return nil,fmt.Errorf("simulation rejected: %s",simulation.Log)}
 gas:=(simulation.GasUsed*12+9)/10
 if gas>20000000{return nil,errors.New("report exceeds gas budget")}
 fee:=(gas+999)/1000
 tx.Fee=std.NewFee(gas,std.NewCoin("ugnot",fee));if err=sign();err!=nil{return nil,err}
 encoded,err:=amino.Marshal(tx);if err!=nil{return nil,err};hash:=sha256.Sum256(encoded)
 return map[string]any{"tx":base64.StdEncoding.EncodeToString(encoded),"hash":hex.EncodeToString(hash[:]),"gasFee":fee},nil
}

func main(){result,err:=run();if err!=nil{json.NewEncoder(os.Stdout).Encode(map[string]string{"error":err.Error()});os.Exit(1)};json.NewEncoder(os.Stdout).Encode(result)}
