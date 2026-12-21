import 'package:flutter_test/flutter_test.dart';
import '../lib/native_agent_owner.dart';
import '../lib/verified_business_directory.dart';

const own='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
VerifiedBusinessListing listing(String id)=>VerifiedBusinessListing(
  id:id,name:'Fixture business',address:'Fixture street',city:'Fixture city',
  area:'Fixture area',province:'Eastern Cape',type:'retail',mapPending:true);

void main(){
  test('approved native status retains canonical registration id only for approved account',(){
    final data=<String,dynamic>{'schema':1,'state':'approved','revision':2,'businessApproved':true,
      'membershipActive':true,'registrationId':own};
    expect(NativeOwnerStatus.parse(data).registrationId,own);
    expect(NativeOwnerStatus.parse({...data,'state':'pending_review','businessApproved':false,'membershipActive':false}).registrationId,isNull);
    expect(NativeOwnerStatus.parse({...data,'registrationId':'wrong'}).registrationId,isNull);
  });
  test('owner public profile matches canonical registration even when businesses share names',() async {
    final result=await findOwnerPublicProfile(own,'Fixture business',search:(q)async{
      expect(q,'Fixture business');
      return [listing(other),listing(own)];
    });
    expect(result?.id,own);
    expect(result?.mapPending,true);
    expect(await findOwnerPublicProfile(own,'Fixture business',search:(_)async=>[listing(other)]),isNull);
    expect(await findOwnerPublicProfile(null,'Fixture business',search:(_)async=>throw StateError('must not request')),isNull);
  });
}
