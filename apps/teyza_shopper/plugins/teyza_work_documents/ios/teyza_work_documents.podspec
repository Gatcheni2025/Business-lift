Pod::Spec.new do |s|
  s.name = 'teyza_work_documents'
  s.version = '1.0.0'
  s.summary = 'Private PDF document picker'
  s.homepage = 'https://teyza.co.za'
  s.license = { :type => 'Proprietary' }
  s.author = { 'Teyza' => 'support@teyza.co.za' }
  s.source = { :path => '.' }
  s.source_files = 'Classes/**/*'
  s.dependency 'Flutter'
  s.platform = :ios, '13.0'
  s.swift_version = '5.0'
end
