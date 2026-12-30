// QA fixtures only. No public API, storage, sign-in or entitlement changes.
enum Step186 { face, id, address, gps, bank }

List<Step186> stepsFor(String role) {
  if(!const {'seller','lender','borrower'}.contains(role)) throw ArgumentError('Unknown role');
  return [Step186.face,Step186.id,Step186.address,Step186.gps,if(role!='borrower')Step186.bank];
}

class TrialEvidence {
  final bool live, document, precise, bankVerified;
  final String face, portrait, name, resident, accountHolder;
  final int days, seconds;
  final double distance, accuracy;
  const TrialEvidence({this.live=false,this.document=false,this.precise=false,this.bankVerified=false,
    this.face='',this.portrait='',this.name='',this.resident='',this.accountHolder='',
    this.days=-1,this.seconds=-1,this.distance=-1,this.accuracy=-1});

  Step186? firstIssue(String role){
    final requiredSteps=stepsFor(role);
    String normal(String s)=>s.trim().toUpperCase().replaceAll(RegExp(r'\s+'),' ');
    if(!live||face.trim().isEmpty)return Step186.face;
    if(!document||portrait!=face||normal(name).isEmpty)return Step186.id;
    if(days<0||days>90||normal(resident)!=normal(name))return Step186.address;
    if(!precise||seconds<0||seconds>300||!accuracy.isFinite||accuracy<=0||
       accuracy>50||!distance.isFinite||distance<0||distance+accuracy>100)return Step186.gps;
    if(requiredSteps.contains(Step186.bank)&&(!bankVerified||normal(accountHolder)!=normal(name)))return Step186.bank;
    return null;
  }
}

// Simulates provider comparisons on fictional data for the offline walkthrough.
TrialEvidence example186(Set<Step186> completed,Step186? mismatch){
  bool valid(Step186 k)=>completed.contains(k)&&mismatch!=k;
  return TrialEvidence(live:valid(Step186.face),face:'fixture-A',document:completed.contains(Step186.id),
    portrait:valid(Step186.id)?'fixture-A':'fixture-B',name:'Demo Owner',
    resident:valid(Step186.address)?'Demo Owner':'Other Resident',days:18,
    precise:completed.contains(Step186.gps),seconds:20,distance:valid(Step186.gps)?24:430,accuracy:10,
    accountHolder:valid(Step186.bank)?'Demo Owner':'Other Holder',bankVerified:completed.contains(Step186.bank));
}
